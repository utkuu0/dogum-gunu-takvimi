import { Alert, Platform } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import BackgroundService from 'react-native-background-actions';
import { queryClient } from '../api/queryClient';
import { saveScanSummary } from './db';
import { bestSimilarity } from './faceMatch';
import { createMatch, getPhotoEmbeddings, requestAndroidNotificationPermission } from './scanLoop';
import { getScanEntry, updateScanEntry, type MatchItem, type ScanStats } from './scanStore';
import { getMatchThreshold } from './settings';

/*
 * Her arkadaşın taraması kendi ilerlemesi, sonucu ve iptali olan ayrı bir iştir. Model ve
 * Android arka plan servisi tek olduğu için işler galeriyi ortak bir döngüde dolaşır:
 * sonradan başlayan iş döngünün o anki yerinden katılır, listenin sonuna gelince başa dönüp
 * kaçırdığı fotoğrafları da tarar. Aynı fotoğraf iki kez işlenmez.
 */

interface Job {
  references: number[][];
  processed: number;
  matches: MatchItem[];
  stats: Omit<ScanStats, 'threshold'>;
}

const jobs = new Map<string, Job>();
let running = false;
/** Galerideki fotoğraf sayısı; liste okunana kadar 0. */
let total = 0;
let threshold = 0;

export async function startGalleryScan(
  friendId: string,
  references: number[][],
  color: string
): Promise<void> {
  if (jobs.has(friendId)) return;
  jobs.set(friendId, {
    references,
    processed: 0,
    matches: [],
    stats: { withFace: 0, failed: 0, firstError: null, best: -1 },
  });
  updateScanEntry(friendId, {
    error: null,
    matches: getScanEntry(friendId).matches.filter((m) => m.source !== 'device'),
    scanState: { phase: 'scanning', processed: 0, total },
  });

  // Süren bir tarama varsa yeni iş ona kendiliğinden katılır.
  if (!running) await startEngine(color);
}

/** Yalnızca bu arkadaşın taramasını durdurur; diğerleri sürer. */
export async function cancelGalleryScan(friendId: string): Promise<void> {
  const job = jobs.get(friendId);
  if (job) await finishJob(friendId, job, true);
}

async function finishJob(friendId: string, job: Job, cancelled: boolean): Promise<void> {
  jobs.delete(friendId);
  updateScanEntry(friendId, {
    scanState: {
      phase: 'done',
      processed: job.processed,
      total,
      cancelled,
      stats: { ...job.stats, threshold },
    },
  });
  try {
    await saveScanSummary(friendId, {
      scannedAt: Date.now(),
      processed: job.processed,
      total,
      cancelled,
      matches: job.matches,
    });
    await queryClient.invalidateQueries({ queryKey: ['scanSummary', friendId] });
  } catch {
    // Özet kaydedilemese de ekrandaki sonuçlar kullanılabilir.
  }
}

function failAll(message: string): void {
  for (const friendId of jobs.keys()) {
    updateScanEntry(friendId, { error: message, scanState: { phase: 'idle' } });
  }
  jobs.clear();
}

async function startEngine(color: string): Promise<void> {
  running = true;
  total = 0;
  try {
    const permission = await MediaLibrary.requestPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('İzin gerekli', 'Galeriyi tarayabilmek için medya erişim izni vermelisin.');
      failAll('Galeri izni verilmedi.');
      running = false;
      return;
    }

    const metadata = await new MediaLibrary.Query()
      .eq(MediaLibrary.AssetField.MEDIA_TYPE, MediaLibrary.MediaType.IMAGE)
      .orderBy({ key: MediaLibrary.AssetField.CREATION_TIME, ascending: false })
      .exeForMetadata();
    threshold = await getMatchThreshold();
    total = metadata.length;

    const run = () => runEngine(metadata, color);
    if (Platform.OS === 'android') {
      await requestAndroidNotificationPermission();
      await BackgroundService.start(run, {
        taskName: 'GaleriTaramasi',
        taskTitle: 'Galeri taranıyor',
        taskDesc: `0 / ${total} fotoğraf tarandı`,
        taskIcon: { name: 'ic_launcher', type: 'mipmap' },
        color,
        foregroundServiceType: ['dataSync'],
        progressBar: { max: total, value: 0, indeterminate: false },
      });
    } else {
      await run();
    }
  } catch (err) {
    failAll(err instanceof Error ? `Tarama başlatılamadı: ${err.message}` : 'Tarama başlatılamadı.');
    running = false;
  }
}

async function runEngine(metadata: MediaLibrary.AssetMetadata[], color: string): Promise<void> {
  const serviceStopped = () => Platform.OS === 'android' && !BackgroundService.isRunning();

  try {
    for (let index = 0; jobs.size > 0 && !serviceStopped(); index++) {
      if (total > 0) await processPhoto(metadata[index % total].id);

      for (const [friendId, job] of jobs) {
        if (job.processed >= total) await finishJob(friendId, job, false);
      }

      if (Platform.OS === 'android' && jobs.size > 0) {
        // Bildirim, bitmesine en çok iş kalan taramayı gösterir.
        const processed = Math.min(...[...jobs.values()].map((job) => job.processed));
        BackgroundService.updateNotification({
          taskTitle: jobs.size > 1 ? `Galeri taranıyor (${jobs.size} kişi)` : 'Galeri taranıyor',
          taskDesc: `${processed} / ${total} fotoğraf tarandı`,
          progressBar: { max: total, value: processed, indeterminate: false },
        }).catch(() => {});
      }
    }

    // Servis dışarıdan durdurulduysa kalan işler yarıda kalmış sayılır.
    if (serviceStopped()) {
      for (const [friendId, job] of jobs) await finishJob(friendId, job, true);
    }
  } finally {
    if (Platform.OS === 'android' && BackgroundService.isRunning()) {
      await BackgroundService.stop();
    }
    running = false;
    // Servis kapanırken başlatılan bir tarama varsa onun için döngüyü yeniden aç.
    if (jobs.size > 0) void startEngine(color);
  }
}

async function processPhoto(assetId: string): Promise<void> {
  let embeddings: number[][] = [];
  let failure: string | null = null;
  // Bozuk/okunamayan tek bir fotoğraf taramanın tamamını durdurmasın.
  const report = (err: unknown) => {
    failure = err instanceof Error ? err.message : String(err);
    console.warn(`Fotoğraf taranamadı (${assetId}): ${failure}`);
  };
  try {
    embeddings = await getPhotoEmbeddings(assetId);
  } catch (err) {
    report(err);
  }

  let match: MatchItem | null = null;
  for (const [friendId, job] of [...jobs]) {
    const similarity = bestSimilarity(job.references, embeddings);
    if (similarity >= threshold) {
      try {
        match ??= await createMatch(assetId, similarity);
      } catch (err) {
        report(err);
      }
    }
    // Beklerken bu iş iptal edilmiş olabilir.
    if (jobs.get(friendId) !== job) continue;

    if (match && similarity >= threshold) {
      job.matches = [...job.matches, { ...match, similarity }].sort(
        (a, b) => b.similarity - a.similarity
      );
      const others = getScanEntry(friendId).matches.filter((m) => m.source !== 'device');
      updateScanEntry(friendId, {
        matches: [...others, ...job.matches].sort((a, b) => b.similarity - a.similarity),
      });
    }

    job.processed++;
    if (embeddings.length > 0) job.stats.withFace++;
    if (failure) {
      job.stats.failed++;
      job.stats.firstError ??= failure;
    }
    job.stats.best = Math.max(job.stats.best, similarity);
    updateScanEntry(friendId, {
      scanState: {
        phase: 'scanning',
        processed: job.processed,
        total,
        stats: { ...job.stats, threshold },
      },
    });
  }
}
