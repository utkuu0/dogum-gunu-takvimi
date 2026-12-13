import { useState, useMemo } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import {
  parseDateOnly,
  toDateOnly,
  type Birthday,
  type Friend,
  type UpdateFriendInput,
} from '@dogum-gunu/shared';
import { apiClient } from '../../../src/api/client';
import { Avatar } from '../../../src/components/Avatar';
import { Button } from '../../../src/components/Button';
import { FacePhotos } from '../../../src/components/FacePhotos';
import { deleteFaceData, getScanSummary, setProfileReference } from '../../../src/faceMatch/db';
import { loadFaceReferences } from '../../../src/faceMatch/references';
import { updateScanEntry } from '../../../src/faceMatch/scanStore';
import { cancelGalleryScan } from '../../../src/faceMatch/galleryScan';
import { tryGetReferenceFace } from '../../../src/faceMatch/faceMatch';
import { radius, spacing, type Theme } from '../../../src/theme/theme';
import { useTheme } from '../../../src/theme/ThemeContext';

export default function FriendDetailScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['friends', 'detail', id],
    queryFn: async () => {
      const { data } = await apiClient.get<Friend>(`/friends/${id}`);
      return data;
    },
    enabled: Boolean(id),
  });

  const { data: faceReferences } = useQuery({
    queryKey: ['faceReferences', id],
    queryFn: () => loadFaceReferences(id, data?.photoUrl),
    enabled: Boolean(data),
  });
  const hasFaceProfile = Boolean(faceReferences?.length);

  const { data: scanSummary } = useQuery({
    queryKey: ['scanSummary', id],
    queryFn: () => getScanSummary(id),
    enabled: Boolean(id),
  });

  const updateMutation = useMutation({
    mutationFn: (input: UpdateFriendInput) => apiClient.patch(`/friends/${id}`, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['friends'] });
      setIsEditing(false);
    },
    onError: (err) => {
      Alert.alert(
        'Güncellenemedi',
        err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.'
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.delete(`/friends/${id}`),
    onMutate: async () => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['friends'] }),
        queryClient.cancelQueries({ queryKey: ['friends', 'upcoming'] }),
      ]);

      const previousAll = queryClient.getQueryData<Birthday[]>(['friends']);
      const previousUpcoming = queryClient.getQueryData<Birthday[]>(['friends', 'upcoming']);

      const remove = (list?: Birthday[]) => list?.filter((friend) => friend.friendId !== id);
      queryClient.setQueryData<Birthday[] | undefined>(['friends'], remove(previousAll));
      queryClient.setQueryData<Birthday[] | undefined>(
        ['friends', 'upcoming'],
        remove(previousUpcoming)
      );

      return { previousAll, previousUpcoming };
    },
    onError: (err, _vars, context) => {
      if (context) {
        queryClient.setQueryData(['friends'], context.previousAll);
        queryClient.setQueryData(['friends', 'upcoming'], context.previousUpcoming);
      }
      Alert.alert('Silinemedi', err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['friends'] });
      queryClient.invalidateQueries({ queryKey: ['friends', 'upcoming'] });
      void cancelGalleryScan(id).then(() => deleteFaceData(id));
    },
  });

  function confirmDelete() {
    Alert.alert('Arkadaşı sil', `${data?.name} silinsin mi? Bu işlem geri alınamaz.`, [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () => {
          router.back();
          deleteMutation.mutate();
        },
      },
    ]);
  }

  function handleSave(input: UpdateFriendInput, photoChanged: boolean) {
    updateMutation.mutate(input);
    if (photoChanged) {
      (async () => {
        try {
          const face = input.photoUrl ? await tryGetReferenceFace(input.photoUrl) : null;
          await setProfileReference(id, face);
          if (!face && input.photoUrl) {
            Alert.alert(
              'Yüz bulunamadı',
              'Bu fotoğrafta yüz tespit edilemedi. Yüzün net göründüğü başka bir fotoğraf dene.'
            );
          }
        } catch (err) {
          Alert.alert(
            'Yüz profili oluşturulamadı',
            err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.'
          );
        }
        updateScanEntry(id, { matches: [], scanState: { phase: 'idle' } });
        queryClient.invalidateQueries({ queryKey: ['faceReferences', id] });
        queryClient.invalidateQueries({ queryKey: ['scanSummary', id] });
      })();
    }
  }

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (isError || !data) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Arkadaş bulunamadı.</Text>
      </View>
    );
  }

  if (isEditing) {
    return (
      <EditFriendForm
        friend={data}
        isSaving={updateMutation.isPending}
        onCancel={() => setIsEditing(false)}
        onSave={handleSave}
      />
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.header}>
        <Avatar name={data.name} photoUrl={data.photoUrl} size={96} />
        <Text style={styles.name}>{data.name}</Text>
        <Text style={styles.meta}>
          {format(parseDateOnly(data.birthDate), 'd MMMM yyyy', { locale: tr })}
        </Text>
      </View>

      {data.notes && (
        <View style={styles.notesBox}>
          <Text style={styles.notesLabel}>Not</Text>
          <Text style={styles.notes}>{data.notes}</Text>
        </View>
      )}

      {hasFaceProfile && (
        <Button
          label="Galeride bul"
          icon="images-outline"
          onPress={() => router.push({ pathname: '/friend/[id]/scan', params: { id } })}
        />
      )}
      {hasFaceProfile && scanSummary && (
        <Text style={styles.scanInfo}>
          Son tarama {format(scanSummary.scannedAt, 'd MMMM HH:mm', { locale: tr })} ·{' '}
          {scanSummary.processed} fotoğraf · {scanSummary.matches.length} eşleşme
          {scanSummary.cancelled ? ' (yarıda kaldı)' : ''}
        </Text>
      )}

      <View style={styles.actions}>
        <Button
          label="Düzenle"
          variant="secondary"
          onPress={() => setIsEditing(true)}
          style={styles.action}
        />
        <Button
          label="Sil"
          variant="danger"
          onPress={confirmDelete}
          disabled={deleteMutation.isPending}
          style={styles.action}
        />
      </View>

      {faceReferences && <FacePhotos friendId={id} references={faceReferences} />}
    </ScrollView>
  );
}

interface EditFriendFormProps {
  friend: Friend;
  isSaving: boolean;
  onCancel: () => void;
  onSave: (input: UpdateFriendInput, photoChanged: boolean) => void;
}

function EditFriendForm({ friend, isSaving, onCancel, onSave }: EditFriendFormProps) {
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [name, setName] = useState(friend.name);
  const [birthDate, setBirthDate] = useState(parseDateOnly(friend.birthDate));
  const [notes, setNotes] = useState(friend.notes ?? '');
  const [photoUrl, setPhotoUrl] = useState(friend.photoUrl);
  const [photoChanged, setPhotoChanged] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  function handlePickPhoto() {
    (async () => {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('İzin gerekli', 'Fotoğraf seçebilmek için galeri erişim izni vermelisin.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        allowsEditing: true,
        aspect: [1, 1],
      });

      if (!result.canceled && result.assets.length > 0) {
        setPhotoUrl(result.assets[0].uri);
        setPhotoChanged(true);
      }
    })();
  }

  function handleDateChange(_event: DateTimePickerEvent, selected?: Date) {
    if (Platform.OS === 'android') {
      setShowPicker(false);
    }
    if (selected) {
      setBirthDate(parseDateOnly(toDateOnly(selected)));
    }
  }

  function handleSave() {
    if (!name.trim()) {
      Alert.alert('Eksik bilgi', 'İsim gerekli.');
      return;
    }
    onSave(
      {
        name: name.trim(),
        birthDate: toDateOnly(birthDate),
        notes: notes.trim() || null,
        photoUrl,
      },
      photoChanged
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Pressable style={styles.photoPicker} onPress={handlePickPhoto}>
        <Avatar name={name} photoUrl={photoUrl} size={96} />
        <Text style={styles.photoLabel}>Fotoğrafı değiştir</Text>
      </Pressable>

      <View>
        <Text style={styles.label}>İsim</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} />

        <Text style={styles.label}>Doğum tarihi</Text>
        <Pressable style={styles.input} onPress={() => setShowPicker(true)}>
          <Text style={styles.dateText}>{format(birthDate, 'd MMMM yyyy', { locale: tr })}</Text>
        </Pressable>
        {showPicker && (
          <DateTimePicker
            value={birthDate}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            maximumDate={new Date()}
            themeVariant={theme.isDark ? 'dark' : 'light'}
            onChange={handleDateChange}
          />
        )}
        {showPicker && Platform.OS === 'ios' && (
          <Pressable style={styles.doneButton} onPress={() => setShowPicker(false)}>
            <Text style={styles.doneButtonText}>Tamam</Text>
          </Pressable>
        )}

        <Text style={styles.label}>Not</Text>
        <TextInput
          style={[styles.input, styles.notesInput]}
          value={notes}
          onChangeText={setNotes}
          multiline
        />
      </View>

      <View style={styles.actions}>
        <Button
          label="Vazgeç"
          variant="secondary"
          onPress={onCancel}
          disabled={isSaving}
          style={styles.action}
        />
        <Button label="Kaydet" onPress={handleSave} loading={isSaving} style={styles.action} />
      </View>
    </ScrollView>
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.background,
    },
    container: {
      flexGrow: 1,
      backgroundColor: colors.background,
      padding: spacing.lg,
      gap: spacing.sm,
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.background,
    },
    header: {
      alignItems: 'center',
      gap: spacing.xs,
      marginVertical: spacing.lg,
    },
    name: {
      ...typography.title,
      marginTop: spacing.sm,
    },
    meta: {
      ...typography.caption,
    },
    notesBox: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.lg,
      marginBottom: spacing.sm,
    },
    notesLabel: {
      ...typography.small,
      marginBottom: spacing.xs,
    },
    notes: {
      ...typography.body,
      lineHeight: 21,
    },
    actions: {
      flexDirection: 'row',
      gap: spacing.md,
      marginTop: spacing.sm,
    },
    action: {
      flex: 1,
    },
    photoPicker: {
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    photoLabel: {
      ...typography.caption,
      color: colors.primary,
      fontWeight: '600',
    },
    label: {
      ...typography.small,
      marginTop: spacing.md,
      marginBottom: spacing.xs,
    },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      justifyContent: 'center',
      minHeight: 48,
      fontSize: 15,
      color: colors.textPrimary,
    },
    notesInput: {
      minHeight: 96,
      textAlignVertical: 'top',
    },
    dateText: {
      fontSize: 15,
      color: colors.textPrimary,
    },
    doneButton: {
      alignSelf: 'flex-end',
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    doneButtonText: {
      color: colors.primary,
      fontWeight: '600',
    },
    scanInfo: {
      ...typography.caption,
      textAlign: 'center',
    },
    errorText: {
      color: colors.danger,
    },
  });
