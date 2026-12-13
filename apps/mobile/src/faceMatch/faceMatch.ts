import { Image } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import FaceDetection, { type Face } from '@react-native-ml-kit/face-detection';
import { decode as decodeJpeg } from 'jpeg-js';
import { toByteArray as base64ToByteArray } from 'base64-js';
import { loadTensorflowModel, type Tensor, type TensorflowModel } from 'react-native-fast-tflite';
import { cosineSimilarity } from '@dogum-gunu/shared';
import {
  ALIGNED_SIZE,
  FACE_TEMPLATE,
  fitSimilarity,
  mirrorAligned,
  sourceBounds,
  warpToAligned,
  type Point,
} from './align';

// LFW yüz çiftlerinde hizalanmış kırpımla ölçüldü: 0.55'te aynı kişinin ~%93'ü yakalanıyor,
// farklı kişiler neredeyse hiç karışmıyor.
export const DEFAULT_MATCH_THRESHOLD = 0.55;

// Modern telefon fotoğrafları 12MP+ olabiliyor; ML Kit'i orijinal boyutta çalıştırmak
// (özellikle galeri taraması gibi art arda çok fotoğraf işlerken) OutOfMemoryError'a
// yol açıyor. Tespiti bu boyuta küçültülmüş bir kopya üzerinde yapıyoruz — yüz tespiti
// için fazlasıyla yeterli, MobileFaceNet zaten 112x112'lik bir yüz görüntüsü bekliyor.
const DETECTION_MAX_DIMENSION = 1024;

let modelPromise: Promise<TensorflowModel> | null = null;

// Yayın (release) sürümlerinde Metro asset'i "assets_models_mobilefacenet" gibi bir Android
// kaynak adına çevirir ve react-native-fast-tflite bunu URL sanıp MalformedURLException verir.
// Bu yüzden orada modeli bir kez indirip cihazda saklıyor, file:// adresiyle yüklüyoruz.
const MODEL_URL =
  'https://raw.githubusercontent.com/utkuu0/dogum-gunu-takvimi/master/apps/mobile/assets/models/mobilefacenet.tflite';
const MODEL_FILE_NAME = 'mobilefacenet.tflite';
const MODEL_FILE_SIZE = 5233552;

async function ensureModelFileUri(): Promise<string> {
  const file = new File(Paths.document, MODEL_FILE_NAME);
  if (file.exists && file.size === MODEL_FILE_SIZE) {
    return file.uri;
  }
  const downloaded = await File.downloadFileAsync(MODEL_URL, file, { idempotent: true });
  if (downloaded.size !== MODEL_FILE_SIZE) {
    throw new Error(
      'Yüz tanıma modeli eksik indirildi, internet bağlantını kontrol edip tekrar dene.'
    );
  }
  return downloaded.uri;
}

async function loadModel(): Promise<TensorflowModel> {
  try {
    // Metro'nun modeli statik asset olarak paketleyebilmesi için require() gerekiyor.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return await loadTensorflowModel(require('../../assets/models/mobilefacenet.tflite'), []);
  } catch {
    const uri = await ensureModelFileUri();
    return loadTensorflowModel({ url: uri }, []);
  }
}

/** Modeli tek seferliğine belleğe yükler ve tekrar kullanır. */
export function getFaceMatchModel(): Promise<TensorflowModel> {
  if (!modelPromise) {
    modelPromise = loadModel().catch((err) => {
      modelPromise = null; // hata kalıcı olmasın, sonraki denemede tekrar dene
      throw err;
    });
  }
  return modelPromise;
}

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

interface DetectionSource {
  /** Tespitin ve sonraki kırpmanın yapıldığı (gerekirse küçültülmüş) fotoğrafın uri'si. */
  uri: string;
  width: number;
  height: number;
  faces: Face[];
}

/**
 * Fotoğrafı (gerekirse) DETECTION_MAX_DIMENSION'a küçültür, yüzleri o kopya üzerinde
 * tespit eder. Kırpma da aynı kopyadan yapılmalı (aksi halde yüz koordinatları orijinal
 * boyutla uyuşmaz).
 */
async function detectFaces(uri: string): Promise<DetectionSource> {
  const original = await getImageSize(uri);
  const longestSide = Math.max(original.width, original.height);

  let detectionUri = uri;
  let width = original.width;
  let height = original.height;

  if (longestSide > DETECTION_MAX_DIMENSION) {
    const scale = DETECTION_MAX_DIMENSION / longestSide;
    width = Math.round(original.width * scale);
    height = Math.round(original.height * scale);

    const imageRef = await ImageManipulator.manipulate(uri).resize({ width, height }).renderAsync();
    const resized = await imageRef.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
    detectionUri = resized.uri;
  }

  const faces = await FaceDetection.detect(detectionUri, {
    performanceMode: 'accurate',
    landmarkMode: 'all',
    contourMode: 'none',
    classificationMode: 'none',
  });

  return { uri: detectionUri, width, height, faces };
}

function pickLargestFace(faces: Face[]): Face {
  return faces.reduce((largest, face) =>
    face.frame.width * face.frame.height > largest.frame.width * largest.frame.height
      ? face
      : largest
  );
}

interface AlignedFace {
  /** Modele girecek 112x112 RGBA görüntü. */
  rgba: Uint8Array;
  /** Hizalama öncesi yüz kırpımı; referans fotoğraf listesinde gösteriliyor. */
  thumbnail: string;
}

/** ML Kit'in göz/burun/ağız noktaları, FACE_TEMPLATE sırasında (fotoğrafta soldan sağa). */
function facePoints(face: Face): Point[] | null {
  const marks = face.landmarks;
  const leftEye = marks?.leftEye?.position;
  const rightEye = marks?.rightEye?.position;
  const nose = marks?.noseBase?.position;
  const mouthLeft = marks?.mouthLeft?.position;
  const mouthRight = marks?.mouthRight?.position;
  if (!leftEye || !rightEye || !nose || !mouthLeft || !mouthRight) return null;

  // ML Kit sol/sağı kişiye göre adlandırıyor; platform farkı olmasın diye x'e göre sırala.
  const byX = (p: Point, q: Point) => p.x - q.x;
  return [...[leftEye, rightEye].sort(byX), nose, ...[mouthLeft, mouthRight].sort(byX)];
}

/** Noktalar bulunamazsa (çok yan dönük yüz vb.) yüz kutusunu ortalayan yaklaşık noktalar. */
function pointsFromFrame({ frame }: Face): Point[] {
  return FACE_TEMPLATE.map(({ x, y }) => ({
    x: frame.left - frame.width * 0.25 + (x / ALIGNED_SIZE) * frame.width * 1.5,
    y: frame.top - frame.height * 0.25 + (y / ALIGNED_SIZE) * frame.height * 1.5,
  }));
}

async function alignFace(source: DetectionSource, face: Face): Promise<AlignedFace> {
  const points = facePoints(face) ?? pointsFromFrame(face);
  const transform = fitSimilarity(points);
  const bounds = sourceBounds(transform);

  const originX = Math.max(0, Math.floor(bounds.left));
  const originY = Math.max(0, Math.floor(bounds.top));
  const width = Math.min(source.width, Math.ceil(bounds.right)) - originX;
  const height = Math.min(source.height, Math.ceil(bounds.bottom)) - originY;

  // Büyük yüzleri önce ImageManipulator ile küçült: hem örnekleme kırıklanmaz hem de
  // JS tarafında çözülecek JPEG küçük kalır.
  const scale = Math.min(1, Math.hypot(transform.a, transform.b));
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));

  const imageRef = await ImageManipulator.manipulate(source.uri)
    .crop({ originX, originY, width, height })
    .resize({ width: outWidth, height: outHeight })
    .renderAsync();
  const result = await imageRef.saveAsync({ format: SaveFormat.JPEG, compress: 1, base64: true });

  if (!result.base64) {
    throw new Error('Kırpılan yüz fotoğrafı base64 formatına çevrilemedi.');
  }

  const crop = decodeJpegBase64(result.base64);
  const cropPoints = points.map((p) => ({
    x: (p.x - originX) * (crop.width / width),
    y: (p.y - originY) * (crop.height / height),
  }));

  return {
    rgba: warpToAligned(crop.data, crop.width, crop.height, fitSimilarity(cropPoints)),
    thumbnail: `data:image/jpeg;base64,${result.base64}`,
  };
}

/** jpeg-js her zaman RGBA (4 kanal) döner; JPEG'de alfa olmasa da 255 ile doldurulur. */
function decodeJpegBase64(base64: string) {
  return decodeJpeg(base64ToByteArray(base64), { useTArray: true });
}

function rgbaToModelInputBuffer(rgba: Uint8Array, dataType: Tensor['dataType']): ArrayBuffer {
  const pixelCount = rgba.length / 4;

  if (dataType === 'uint8') {
    const out = new Uint8Array(pixelCount * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      out[j] = rgba[i];
      out[j + 1] = rgba[i + 1];
      out[j + 2] = rgba[i + 2];
    }
    return out.buffer;
  }

  if (dataType !== 'float32') {
    console.warn(
      `Beklenmeyen model girdi tipi "${dataType}", float32 gibi işleniyor. ` +
        'Gerekirse rgbaToModelInputBuffer fonksiyonunu bu tipe göre güncelle.'
    );
  }

  // float32 modeller genelde [-1, 1] aralığında normalize edilmiş piksel bekler.
  const out = new Float32Array(pixelCount * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    out[j] = (rgba[i] - 127.5) / 127.5;
    out[j + 1] = (rgba[i + 1] - 127.5) / 127.5;
    out[j + 2] = (rgba[i + 2] - 127.5) / 127.5;
  }
  return out.buffer;
}

function outputBufferToEmbedding(buffer: ArrayBuffer, dataType: Tensor['dataType']): number[] {
  switch (dataType) {
    case 'float32':
      return Array.from(new Float32Array(buffer));
    case 'uint8':
      return Array.from(new Uint8Array(buffer));
    case 'int8':
      return Array.from(new Int8Array(buffer));
    default:
      throw new Error(`Desteklenmeyen model çıktı veri tipi: ${dataType}`);
  }
}

async function runModel(rgba: Uint8Array): Promise<number[]> {
  const model = await getFaceMatchModel();
  const inputBuffer = rgbaToModelInputBuffer(rgba, model.inputs[0].dataType);
  const [outputBuffer] = await model.run([inputBuffer]);
  return outputBufferToEmbedding(outputBuffer, model.outputs[0].dataType);
}

export interface EmbeddedFace {
  embedding: number[];
  thumbnail: string;
}

/** Yüzü hizalar; yüzün kendisinin ve aynasının embedding'lerini birleştirir. */
async function embedFace(source: DetectionSource, face: Face): Promise<EmbeddedFace> {
  const { rgba, thumbnail } = await alignFace(source, face);
  const straight = await runModel(rgba);
  const mirrored = await runModel(mirrorAligned(rgba));

  const sum = straight.map((value, i) => value + mirrored[i]);
  const norm = Math.hypot(...sum) || 1;
  return { embedding: sum.map((value) => value / norm), thumbnail };
}

/**
 * Bir fotoğraftaki en belirgin yüzü referans olarak hazırlar. Yüz bulunamazsa null döner;
 * arkadaş kaydederken tek bir yüzsüz fotoğraf kaydı engellememeli.
 */
export async function tryGetReferenceFace(photoUri: string): Promise<EmbeddedFace | null> {
  const source = await detectFaces(photoUri);
  if (source.faces.length === 0) return null;
  return embedFace(source, pickLargestFace(source.faces));
}

/**
 * Grup fotoğrafında referanslara en çok benzeyen yüzü döndürür ("bu o" diye eklemek için).
 */
export async function getBestMatchingFace(
  photoUri: string,
  references: number[][]
): Promise<EmbeddedFace | null> {
  const source = await detectFaces(photoUri);
  let best: EmbeddedFace | null = null;
  let bestScore = -Infinity;
  for (const face of source.faces) {
    const embedded = await embedFace(source, face);
    const score = bestSimilarity(references, [embedded.embedding]);
    if (score > bestScore) {
      best = embedded;
      bestScore = score;
    }
  }
  return best;
}

/** Fotoğraftaki yüzlerden herhangi birinin, referanslardan herhangi birine en yüksek benzerliği. */
export function bestSimilarity(references: number[][], embeddings: number[][]): number {
  let best = -1;
  for (const reference of references) {
    for (const embedding of embeddings) {
      best = Math.max(best, cosineSimilarity(reference, embedding));
    }
  }
  return best;
}

/**
 * Bir fotoğraftaki TÜM yüzlerin embedding'lerini döndürür (galeri taraması için).
 * Yüz yoksa hata fırlatmaz, boş dizi döner.
 */
export async function getAllFaceEmbeddings(photoUri: string): Promise<number[][]> {
  const source = await detectFaces(photoUri);
  const embeddings: number[][] = [];
  for (const face of source.faces) {
    embeddings.push((await embedFace(source, face)).embedding);
  }
  return embeddings;
}

/**
 * Galeri taraması sonuç grid'inde göstermek için küçük bir önizleme kopyası üretir.
 * Orijinal fotoğrafları (10+ MP olabiliyor) doğrudan grid'de göstermek çok sayıda
 * eşleşmede ciddi bir UI kasmasına yol açıyor.
 */
export async function createThumbnail(uri: string, maxDimension = 300): Promise<string> {
  const imageRef = await ImageManipulator.manipulate(uri)
    .resize({ width: maxDimension })
    .renderAsync();
  const result = await imageRef.saveAsync({ format: SaveFormat.JPEG, compress: 0.6 });
  return result.uri;
}
