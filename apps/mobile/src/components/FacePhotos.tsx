import { useMemo, useState } from 'react';
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { Button } from './Button';
import { addFaceReference, deleteFaceReference, type FaceReference } from '../faceMatch/db';
import { tryGetReferenceFace, type EmbeddedFace } from '../faceMatch/faceMatch';
import { radius, spacing, type Theme } from '../theme/theme';
import { useTheme } from '../theme/ThemeContext';

interface FacePhotosProps {
  friendId: string;
  references: FaceReference[];
}

/** Arkadaşı farklı görünümleriyle (gözlük, sakal, saç) tanıtmak için referans fotoğraflar. */
export function FacePhotos({ friendId, references }: FacePhotosProps) {
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ uri: string; face: EmbeddedFace } | null>(null);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['faceReferences', friendId] });
    queryClient.invalidateQueries({ queryKey: ['scanSummary', friendId] });
  }

  /** Fotoğrafı seçtirip kırptırır, kaydetmeden önce önizlemeye alır. */
  async function pickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('İzin gerekli', 'Fotoğraf seçebilmek için galeri erişim izni vermelisin.');
      return;
    }

    // Sistemin kırpma ekranı yalnızca tek fotoğraf seçiminde açılıyor.
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled) return;

    setBusy(true);
    try {
      const { uri } = result.assets[0];
      const face = await tryGetReferenceFace(uri);
      if (face) {
        setPreview({ uri, face });
      } else {
        setPreview(null);
        Alert.alert(
          'Yüz bulunamadı',
          'Kırpılan alanda yüz tespit edilemedi. Yüzü biraz daha geniş bırakıp tekrar dene.'
        );
      }
    } catch (err) {
      Alert.alert('Fotoğraf açılamadı', err instanceof Error ? err.message : 'Bilinmeyen hata.');
    } finally {
      setBusy(false);
    }
  }

  async function savePreview(addAnother: boolean) {
    if (!preview) return;
    setBusy(true);
    try {
      await addFaceReference(friendId, preview.face);
      setPreview(null);
      refresh();
    } catch (err) {
      Alert.alert('Fotoğraf eklenemedi', err instanceof Error ? err.message : 'Bilinmeyen hata.');
      return;
    } finally {
      setBusy(false);
    }
    if (addAnother) await pickPhoto();
  }

  function confirmRemove(reference: FaceReference) {
    Alert.alert('Yüz fotoğrafını kaldır', 'Bu fotoğraf tanımada artık kullanılmasın mı?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Kaldır',
        style: 'destructive',
        onPress: () => {
          void deleteFaceReference(friendId, reference.id).then(refresh);
        },
      },
    ]);
  }

  return (
    <View style={styles.box}>
      <Text style={styles.title}>Yüz fotoğrafları</Text>
      <Text style={styles.hint}>
        Gözlüklü, gözlüksüz, sakallı, farklı saçlı birkaç fotoğraf ekle; tanıma belirgin şekilde
        iyileşir. Grup fotoğrafı yerine tek kişilik fotoğraf seç.
      </Text>

      {references.length > 0 && (
        <View style={styles.row}>
          {references.map((reference) => (
            <Pressable
              key={reference.id}
              accessibilityRole="button"
              accessibilityLabel="Yüz fotoğrafını kaldır"
              onPress={() => confirmRemove(reference)}
            >
              <Image source={{ uri: reference.thumbnail }} style={styles.thumbnail} />
              <View style={styles.remove}>
                <Ionicons name="close" size={12} color="#FFFFFF" />
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <Button
        label="Fotoğraf ekle"
        variant="secondary"
        icon="add-outline"
        onPress={pickPhoto}
        loading={busy && !preview}
      />

      <Modal
        visible={preview !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPreview(null)}
      >
        <View style={styles.backdrop}>
          {preview && (
            <View style={styles.sheet}>
              <Text style={styles.title}>Önizleme</Text>
              <Image source={{ uri: preview.uri }} style={styles.previewImage} />
              <View style={styles.faceRow}>
                <Image source={{ uri: preview.face.thumbnail }} style={styles.thumbnail} />
                <Text style={[styles.hint, styles.faceHint]}>Tanımada kullanılacak yüz</Text>
              </View>
              <Button label="Ekle" onPress={() => savePreview(false)} disabled={busy} />
              <Button
                label="Ekle ve bir tane daha seç"
                variant="secondary"
                onPress={() => savePreview(true)}
                disabled={busy}
              />
              <Button
                label="Yeniden seç"
                variant="secondary"
                onPress={pickPhoto}
                loading={busy}
              />
              <Button
                label="Vazgeç"
                variant="danger"
                onPress={() => setPreview(null)}
                disabled={busy}
              />
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    box: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    title: {
      ...typography.small,
    },
    hint: {
      ...typography.caption,
    },
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
    },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.8)',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    sheet: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    previewImage: {
      width: '70%',
      aspectRatio: 1,
      alignSelf: 'center',
      borderRadius: radius.sm,
    },
    faceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    faceHint: {
      flex: 1,
    },
    thumbnail: {
      width: 64,
      height: 64,
      borderRadius: radius.sm,
      backgroundColor: colors.border,
    },
    remove: {
      position: 'absolute',
      top: 3,
      right: 3,
      backgroundColor: 'rgba(0,0,0,0.6)',
      borderRadius: 8,
      padding: 2,
    },
  });
