import { useEffect, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  type ImageStyle,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../../../src/components/Button';
import { queryClient } from '../../../src/api/queryClient';
import {
  addFaceReference,
  clearScanCache,
  getFaceReferences,
  getScanSummary,
} from '../../../src/faceMatch/db';
import { getBestMatchingFace } from '../../../src/faceMatch/faceMatch';
import {
  GooglePhotosAuthCancelledError,
  connectGooglePhotos,
  isGooglePhotosConnected,
} from '../../../src/faceMatch/googlePhotosAuth';
import {
  createPickerSession,
  getDownloadToken,
  listPickedItems,
  savePickedPhotoToGallery,
  waitForSelection,
} from '../../../src/faceMatch/googlePhotosPicker';
import { matchGooglePhotosItems } from '../../../src/faceMatch/scanLoop';
import { cancelGalleryScan, startGalleryScan } from '../../../src/faceMatch/galleryScan';
import { getMatchThreshold } from '../../../src/faceMatch/settings';
import {
  getScanEntry,
  subscribeScanEntry,
  updateScanEntry,
  type MatchItem,
  type ScanEntry,
} from '../../../src/faceMatch/scanStore';
import { radius, spacing, type Theme } from '../../../src/theme/theme';
import { useTheme } from '../../../src/theme/ThemeContext';

export default function ScanScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const [entry, setEntry] = useState<ScanEntry>(() => getScanEntry(id));
  const [references, setReferences] = useState<number[][] | 'loading'>('loading');
  const [confirming, setConfirming] = useState(false);
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    return subscribeScanEntry(id, setEntry);
  }, [id]);

  useEffect(() => {
    getFaceReferences(id).then((list) => setReferences(list.map((r) => r.embedding)));
  }, [id]);

  /** Kullanıcının onayladığı eşleşmeyi referanslara ekler; yeni görünümü de tanınır. */
  async function confirmMatch(uri: string) {
    if (references === 'loading') return;
    setConfirming(true);
    try {
      const face = await getBestMatchingFace(uri, references);
      if (!face) {
        Alert.alert('Yüz bulunamadı', 'Bu fotoğraf eklenemedi.');
        return;
      }
      await addFaceReference(id, face);
      setReferences([...references, face.embedding]);
      queryClient.invalidateQueries({ queryKey: ['faceReferences', id] });
      setPreviewUri(null);
      Alert.alert(
        'Eklendi',
        'Galeriyi tekrar tararsan bu görünümüne benzeyen fotoğraflar da bulunur. Önceden taranan fotoğraflar hızlı geçilir.'
      );
    } catch (err) {
      Alert.alert('Eklenemedi', err instanceof Error ? err.message : 'Bilinmeyen hata.');
    } finally {
      setConfirming(false);
    }
  }

  /** Google Photos eşleşmelerini telefonun galerisine indirir; biri hata verirse diğerleri sürer. */
  async function saveToGallery(items: MatchItem[]) {
    setSaving(true);
    let saved = 0;
    let firstError: string | undefined;
    try {
      const accessToken = await getDownloadToken();
      for (const item of items) {
        if (!item.remote) continue;
        try {
          await savePickedPhotoToGallery(item.remote, accessToken);
          saved += 1;
          setSavedIds((ids) => new Set(ids).add(item.assetId));
        } catch (err) {
          firstError ??= serverMessage(err);
        }
      }
    } catch (err) {
      firstError = serverMessage(err);
    } finally {
      setSaving(false);
    }
    if (firstError) {
      Alert.alert(
        'İndirilemedi',
        `${saved} / ${items.length} fotoğraf kaydedildi. ${firstError}\n\nSeçimin üzerinden bir saat geçtiyse fotoğrafları Google Photos’tan yeniden seç.`
      );
    } else {
      Alert.alert('İndirildi', `${saved} fotoğraf galerine kaydedildi.`);
    }
  }

  // Uygulama kapatılıp açıldıysa son taramanın sonucunu geri getir.
  useEffect(() => {
    getScanSummary(id)
      .then((summary) => {
        if (!summary || getScanEntry(id).scanState.phase !== 'idle') return;
        const { processed, total, cancelled, matches } = summary;
        updateScanEntry(id, {
          matches,
          scanState: { phase: 'done', processed, total, cancelled },
        });
      })
      .catch(() => {});
  }, [id]);

  async function startScan() {
    if (references === 'loading' || references.length === 0) return;
    await startGalleryScan(id, references, colors.primary);
  }

  async function startGooglePhotosPicker() {
    if (references === 'loading' || references.length === 0) return;

    try {
      updateScanEntry(id, { error: null, googlePhotosState: { phase: 'connecting' } });

      const connected = await isGooglePhotosConnected();
      if (!connected) {
        await connectGooglePhotos();
      }

      const session = await createPickerSession();
      WebBrowser.openBrowserAsync(session.pickerUri).catch(() => {});

      updateScanEntry(id, { googlePhotosState: { phase: 'waiting-for-selection' } });

      const completedSession = await waitForSelection(session, () => false);
      await WebBrowser.dismissBrowser().catch(() => {});

      const items = await listPickedItems(completedSession.id);
      if (items.length === 0) {
        updateScanEntry(id, { googlePhotosState: { phase: 'idle' } });
        return;
      }

      const threshold = await getMatchThreshold();
      updateScanEntry(id, {
        googlePhotosState: { phase: 'matching', processed: 0, total: items.length },
      });

      const { matches: found, failed } = await matchGooglePhotosItems(
        items,
        references,
        threshold,
        getDownloadToken,
        (processed, total) => {
          updateScanEntry(id, { googlePhotosState: { phase: 'matching', processed, total } });
        }
      );

      const others = getScanEntry(id).matches.filter((m) => m.source !== 'google-photos');
      updateScanEntry(id, {
        googlePhotosState: { phase: 'done' },
        error:
          failed > 0 ? `${items.length} fotoğraftan ${failed} tanesi indirilemedi veya işlenemedi.` : null,
        matches: [...others, ...found].sort((a, b) => b.similarity - a.similarity),
      });
    } catch (err) {
      if (err instanceof GooglePhotosAuthCancelledError) {
        updateScanEntry(id, { googlePhotosState: { phase: 'idle' } });
        return;
      }
      updateScanEntry(id, {
        googlePhotosState: { phase: 'idle' },
        error: serverMessage(err) ?? 'Google Photos taraması başarısız oldu.',
      });
    }
  }

  async function handleClearCache() {
    await clearScanCache();
    Alert.alert(
      'Tamam',
      'Tarama önbelleği temizlendi. Bir sonraki tarama tüm fotoğrafları yeniden işleyecek.'
    );
  }

  const { scanState, matches, error, googlePhotosState } = entry;
  const scanning = scanState.phase === 'scanning';
  const googlePhotosBusy = googlePhotosState.phase !== 'idle' && googlePhotosState.phase !== 'done';

  const unsaved = matches.filter((m) => m.remote && !savedIds.has(m.assetId));
  const preview = matches.find((m) => m.uri === previewUri);

  if (references === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (references.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>
          Bu arkadaş için kayıtlı bir yüz fotoğrafı yok. Önce arkadaş ekranından net bir
          fotoğraf ekle.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {!scanning ? (
        <Button label="Galeriyi tara" icon="images-outline" onPress={startScan} style={styles.wide} />
      ) : (
        <Button label="İptal" variant="danger" onPress={() => void cancelGalleryScan(id)} style={styles.wide} />
      )}

      <Button
        label="Google Photos’tan seç"
        variant="secondary"
        icon="cloud-outline"
        onPress={startGooglePhotosPicker}
        loading={googlePhotosBusy}
        style={styles.wide}
      />

      <Text style={styles.backgroundHint}>
        Telefonunda olmayan fotoğraflar (örneğin eski cihazındakiler) için Google Photos’tan seç. Açılan
        ekranda kişinin adıyla arayıp fotoğrafları topluca işaretleyebilirsin.
      </Text>

      {googlePhotosState.phase === 'connecting' && (
        <Text style={styles.progressText}>Google Photos yetkilendirmesi bekleniyor…</Text>
      )}
      {googlePhotosState.phase === 'waiting-for-selection' && (
        <Text style={styles.progressText}>
          Tarayıcıda açılan Google Photos ekranında fotoğraf seç, seçim bitince buraya otomatik
          dönülecek.
        </Text>
      )}
      {googlePhotosState.phase === 'matching' && (
        <Text style={styles.progressText}>
          {googlePhotosState.processed} / {googlePhotosState.total} seçilen fotoğraf işleniyor… Bitene
          kadar uygulamayı açık tut.
        </Text>
      )}

      {scanning && (
        <Text style={styles.backgroundHint}>
          {Platform.OS === 'android'
            ? 'Tarama arka planda da sürer. Bu sırada başka bir arkadaşının ekranından onun taramasını da başlatabilirsin.'
            : 'iOS kısıtları nedeniyle tarama sırasında uygulamayı önde tutman gerekiyor.'}
        </Text>
      )}

      {scanState.phase !== 'idle' && (
        <View style={styles.progressBox}>
          {scanning && <ActivityIndicator size="small" />}
          <Text style={styles.progressText}>
            {scanState.phase === 'scanning' &&
              `${scanState.processed} / ${scanState.total} fotoğraf tarandı…`}
            {scanState.phase === 'done' &&
              (scanState.cancelled
                ? `İptal edildi — ${scanState.processed} / ${scanState.total} tarandı.`
                : `Galeri taraması bitti — ${scanState.processed} fotoğraf tarandı.`)}
          </Text>
        </View>
      )}

      {scanState.phase !== 'idle' && scanState.stats && (
        <Text style={styles.progressText} selectable>
          Yüz bulunan: {scanState.stats.withFace} · Hata: {scanState.stats.failed} · En yüksek
          benzerlik:{' '}
          {scanState.stats.best < 0 ? 'yok' : `${(scanState.stats.best * 100).toFixed(0)}%`} (eşik{' '}
          {(scanState.stats.threshold * 100).toFixed(0)}%)
          {scanState.stats.firstError ? `\nİlk hata: ${scanState.stats.firstError}` : ''}
        </Text>
      )}

      {matches.length > 0 && (
        <Text style={styles.resultSummary}>{matches.length} eşleşme bulundu.</Text>
      )}

      {unsaved.length > 0 && (
        <Button
          label={`Google Photos eşleşmelerini indir (${unsaved.length})`}
          variant="secondary"
          icon="download-outline"
          onPress={() => void saveToGallery(unsaved)}
          loading={saving}
          style={styles.wide}
        />
      )}

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {matches.length > 0 && (
        <View style={styles.grid}>
          {matches.map((item) => (
            <Pressable
              key={item.assetId}
              style={styles.gridItem}
              onPress={() => setPreviewUri(item.uri)}
            >
              <MatchThumbnail item={item} style={styles.gridImage} />
              <View style={styles.gridSource}>
                <Ionicons
                  name={item.source === 'device' ? 'phone-portrait-outline' : 'cloud-outline'}
                  size={12}
                  color="#FFFFFF"
                />
              </View>
              <Text style={styles.gridScore}>{(item.similarity * 100).toFixed(0)}%</Text>
            </Pressable>
          ))}
        </View>
      )}

      <Pressable style={styles.clearCacheButton} onPress={handleClearCache} disabled={scanning}>
        <Text style={styles.clearCacheText}>Tarama önbelleğini temizle</Text>
      </Pressable>

      <Modal
        visible={previewUri !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewUri(null)}
      >
        <Pressable style={styles.previewBackdrop} onPress={() => setPreviewUri(null)}>
          {previewUri && (
            <>
              <Image source={{ uri: previewUri }} style={styles.previewImage} resizeMode="contain" />
              <Button
                label="Bu o — tanımaya ekle"
                icon="checkmark-outline"
                onPress={() => confirmMatch(previewUri)}
                loading={confirming}
                disabled={scanning}
              />
              {preview?.remote && (
                <Button
                  label={savedIds.has(preview.assetId) ? 'Galeriye kaydedildi' : 'Galeriye indir'}
                  variant="secondary"
                  icon="download-outline"
                  onPress={() => void saveToGallery([preview])}
                  loading={saving}
                  disabled={savedIds.has(preview.assetId)}
                />
              )}
            </>
          )}
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

/** Sunucunun gönderdiği açıklama varsa onu, yoksa hatanın kendi mesajını döner. */
function serverMessage(err: unknown): string | undefined {
  const data = (err as { response?: { data?: { message?: { message?: unknown } } } }).response?.data;
  if (typeof data?.message?.message === 'string') return data.message.message;
  return err instanceof Error ? err.message : undefined;
}

/** Küçük önizleme önbellekten silinmiş olabilir; o zaman asıl fotoğrafı göster. */
function MatchThumbnail({ item, style }: { item: MatchItem; style: ImageStyle }) {
  const [uri, setUri] = useState(item.thumbnailUri);
  return <Image source={{ uri }} style={style} onError={() => setUri(item.uri)} />;
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    container: {
      flexGrow: 1,
      backgroundColor: colors.background,
      alignItems: 'center',
      padding: spacing.lg,
      gap: spacing.md,
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
      backgroundColor: colors.background,
    },
    wide: {
      alignSelf: 'stretch',
    },
    backgroundHint: {
      ...typography.caption,
      textAlign: 'center',
      paddingHorizontal: spacing.md,
    },
    progressBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    progressText: {
      ...typography.caption,
      textAlign: 'center',
      paddingHorizontal: spacing.md,
    },
    resultSummary: {
      ...typography.small,
      alignSelf: 'flex-start',
    },
    errorBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radius.sm,
      padding: spacing.md,
      alignSelf: 'stretch',
    },
    errorText: {
      color: colors.danger,
    },
    grid: {
      width: '100%',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    gridItem: {
      width: '31.5%',
      aspectRatio: 1,
      borderRadius: radius.sm,
      overflow: 'hidden',
      backgroundColor: colors.border,
    },
    gridImage: {
      width: '100%',
      height: '100%',
    },
    gridSource: {
      position: 'absolute',
      top: 4,
      left: 4,
      backgroundColor: 'rgba(0,0,0,0.55)',
      padding: 3,
      borderRadius: 4,
    },
    gridScore: {
      position: 'absolute',
      bottom: 4,
      right: 4,
      backgroundColor: 'rgba(0,0,0,0.55)',
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '600',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      overflow: 'hidden',
    },
    clearCacheButton: {
      paddingVertical: spacing.sm,
    },
    clearCacheText: {
      ...typography.caption,
      textDecorationLine: 'underline',
    },
    previewBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.9)',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    previewImage: {
      width: '100%',
      height: '70%',
      marginBottom: spacing.lg,
    },
  });
