import { useState, useMemo } from 'react';
import {
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import {
  getNextBirthdayInfo,
  parseDateOnly,
  toDateOnly,
  type Birthday,
  type CreateFriendInput,
  type Friend,
} from '@dogum-gunu/shared';
import { apiClient } from '../../src/api/client';
import { Button } from '../../src/components/Button';
import { setProfileReference } from '../../src/faceMatch/db';
import { tryGetReferenceFace } from '../../src/faceMatch/faceMatch';
import {
  hasShownNotificationPrompt,
  markNotificationPromptShown,
} from '../../src/notifications/notificationPreference';
import {
  registerFcmToken,
  requestNotificationPermission,
} from '../../src/notifications/pushNotifications';
import { radius, spacing, type Theme } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';

export default function NewFriendScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [name, setName] = useState('');
  const [birthDate, setBirthDate] = useState<Date | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation({
    mutationFn: (input: CreateFriendInput) => apiClient.post<Friend>('/friends', input),
    onMutate: async (input) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['friends'] }),
        queryClient.cancelQueries({ queryKey: ['friends', 'upcoming'] }),
      ]);

      const previousAll = queryClient.getQueryData<Birthday[]>(['friends']);
      const previousUpcoming = queryClient.getQueryData<Birthday[]>(['friends', 'upcoming']);

      const info = getNextBirthdayInfo(input.birthDate);
      const optimisticEntry: Birthday = {
        friendId: `temp-${Date.now()}`,
        name: input.name,
        photoUrl: input.photoUrl ?? null,
        birthDate: input.birthDate,
        daysUntil: info.daysUntil,
        turningAge: info.turningAge,
      };

      const insertSorted = (list: Birthday[] = []) =>
        [...list, optimisticEntry].sort((a, b) => a.daysUntil - b.daysUntil);

      queryClient.setQueryData<Birthday[]>(['friends'], insertSorted(previousAll));
      queryClient.setQueryData<Birthday[]>(['friends', 'upcoming'], insertSorted(previousUpcoming));

      return { previousAll, previousUpcoming };
    },
    onError: (err, _input, context) => {
      if (context) {
        queryClient.setQueryData(['friends'], context.previousAll);
        queryClient.setQueryData(['friends', 'upcoming'], context.previousUpcoming);
      }
      Alert.alert(
        'Kaydedilemedi',
        err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.'
      );
    },
    // Bu iş mutate() yerine burada: ekran router.back() ile kapandıktan sonra
    // TanStack Query mutate()'e verilen callback'leri çalıştırmaz. Bilerek await
    // edilmiyor, aksi halde liste yenilemesi (onSettled) bunu beklerdi.
    onSuccess: (response, input) => {
      void handleCreated(response.data.id, input.photoUrl);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['friends'] });
      queryClient.invalidateQueries({ queryKey: ['friends', 'upcoming'] });
    },
  });

  async function handleCreated(friendId: string, photo: string | null | undefined) {
    try {
      const face = photo ? await tryGetReferenceFace(photo) : null;
      if (face) {
        await setProfileReference(friendId, face);
        // Detay ekranı profil yazılmadan açıldıysa "Galeride bul" butonu görünsün.
        queryClient.invalidateQueries({ queryKey: ['faceReferences', friendId] });
      } else if (photo) {
        Alert.alert(
          'Yüz bulunamadı',
          'Bu fotoğrafta yüz tespit edilemedi, o yüzden "Galeride bul" kullanılamaz. Arkadaşı düzenleyip net bir yüz fotoğrafı ekleyebilirsin.'
        );
      }
    } catch (err) {
      Alert.alert(
        'Yüz profili oluşturulamadı',
        err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.'
      );
    }

    const alreadyPrompted = await hasShownNotificationPrompt();
    if (!alreadyPrompted) {
      await markNotificationPromptShown();
      Alert.alert(
        'Doğum günlerini hatırlatalım mı?',
        'İzin verirsen arkadaşlarının doğum gününden bir gün ve bir hafta önce bildirim göndeririz.',
        [
          { text: 'Hayır', style: 'cancel' },
          {
            text: 'Evet',
            onPress: async () => {
              const granted = await requestNotificationPermission();
              if (granted) {
                await registerFcmToken();
              }
            },
          },
        ]
      );
    }
  }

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

  function handleSubmit() {
    if (!name.trim() || !birthDate) {
      Alert.alert('Eksik bilgi', 'İsim ve doğum tarihi gerekli.');
      return;
    }

    router.back();
    mutate({
      name: name.trim(),
      birthDate: toDateOnly(birthDate),
      notes: notes.trim() || null,
      photoUrl,
    });
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Pressable style={styles.photoPicker} onPress={handlePickPhoto}>
        {photoUrl ? (
          <Image source={{ uri: photoUrl }} style={styles.photoPreview} />
        ) : (
          <View style={styles.photoPlaceholder}>
            <Ionicons name="camera-outline" size={28} color={colors.textMuted} />
          </View>
        )}
        <Text style={styles.photoLabel}>Fotoğraf ekle</Text>
      </Pressable>

      <View>
        <Text style={styles.label}>İsim</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="Ayşe Yılmaz"
          placeholderTextColor={colors.textMuted}
        />

        <Text style={styles.label}>Doğum tarihi</Text>
        <Pressable style={styles.input} onPress={() => setShowPicker(true)}>
          <Text style={birthDate ? styles.dateText : styles.datePlaceholder}>
            {birthDate ? format(birthDate, 'd MMMM yyyy', { locale: tr }) : 'Tarih seç'}
          </Text>
        </Pressable>
        {showPicker && (
          <DateTimePicker
            value={birthDate ?? parseDateOnly('2000-01-01')}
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
          placeholder="Sevdiği şeyler, hediye fikirleri..."
          placeholderTextColor={colors.textMuted}
          multiline
        />
      </View>

      <Button label="Kaydet" onPress={handleSubmit} loading={isPending} style={styles.submit} />
    </ScrollView>
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.background,
    },
    container: {
      padding: spacing.lg,
      paddingBottom: spacing.xxl,
    },
    photoPreview: {
      width: 96,
      height: 96,
      borderRadius: radius.full,
    },
    photoPlaceholder: {
      width: 96,
      height: 96,
      borderRadius: radius.full,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    datePlaceholder: {
      fontSize: 15,
      color: colors.textMuted,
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
    submit: {
      marginTop: spacing.xl,
    },
  });
