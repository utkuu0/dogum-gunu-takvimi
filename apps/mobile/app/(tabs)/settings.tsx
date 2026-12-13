import { useEffect, useState, useMemo } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAuth } from '../../src/auth/AuthContext';
import { Avatar } from '../../src/components/Avatar';
import { Button } from '../../src/components/Button';
import { getMatchThreshold, setMatchThreshold } from '../../src/faceMatch/settings';
import { areNotificationsEnabled } from '../../src/notifications/notificationPreference';
import {
  registerFcmToken,
  requestNotificationPermission,
  unregisterFcmToken,
} from '../../src/notifications/pushNotifications';
import { radius, spacing, type Theme } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';

export default function SettingsScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { user, signOut } = useAuth();
  const [threshold, setThreshold] = useState('');
  const [notificationsEnabled, setNotificationsEnabledState] = useState(false);
  const [togglingNotifications, setTogglingNotifications] = useState(false);

  useEffect(() => {
    getMatchThreshold().then((value) => setThreshold(String(value)));
    areNotificationsEnabled().then(setNotificationsEnabledState);
  }, []);

  function handleThresholdChange(value: string) {
    setThreshold(value);
    const parsed = Number(value.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1) {
      setMatchThreshold(parsed);
    }
  }

  async function handleNotificationsToggle(value: boolean) {
    setTogglingNotifications(true);
    try {
      if (value) {
        const granted = await requestNotificationPermission();
        if (!granted) {
          Alert.alert(
            'İzin verilmedi',
            'Bildirim gönderebilmemiz için cihaz ayarlarından bildirim iznini açman gerekiyor.'
          );
          return;
        }
        await registerFcmToken();
        setNotificationsEnabledState(true);
      } else {
        await unregisterFcmToken();
        setNotificationsEnabledState(false);
      }
    } catch (err) {
      Alert.alert('Hata', err instanceof Error ? err.message : 'Bildirim ayarı güncellenemedi.');
    } finally {
      setTogglingNotifications(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {user && (
        <View style={styles.profileCard}>
          <Avatar name={user.name} size={52} />
          <View style={styles.profileText}>
            <Text style={styles.name}>{user.name}</Text>
            <Text style={styles.email}>{user.email}</Text>
          </View>
        </View>
      )}

      <Text style={styles.groupLabel}>Görünüm</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.sectionTitle}>Koyu mod</Text>
            <Text style={styles.sectionHint}>Uygulamayı koyu renklerle göster.</Text>
          </View>
          <Switch
            value={theme.isDark}
            onValueChange={(value) => theme.setMode(value ? 'dark' : 'light')}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      <Text style={styles.groupLabel}>Bildirimler</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.sectionTitle}>Doğum günü bildirimleri</Text>
            <Text style={styles.sectionHint}>
              Yarın ve 1 hafta sonra doğum günü olan arkadaşların için hatırlatma al.
            </Text>
          </View>
          <Switch
            value={notificationsEnabled}
            onValueChange={handleNotificationsToggle}
            disabled={togglingNotifications}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      <Text style={styles.groupLabel}>Yüz Tanıma</Text>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Galeride bul eşik değeri</Text>
        <Text style={styles.sectionHint}>
          0 ile 1 arası — yükseltmek daha az ama daha kesin eşleşme, düşürmek daha çok ama daha az
          kesin eşleşme verir.
        </Text>
        <TextInput
          style={styles.input}
          value={threshold}
          onChangeText={handleThresholdChange}
          keyboardType="decimal-pad"
        />
      </View>

      <Button label="Çıkış yap" variant="danger" onPress={() => signOut()} />
    </ScrollView>
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    content: {
      padding: spacing.lg,
      paddingBottom: spacing.xxl,
    },
    profileCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      marginBottom: spacing.xl,
    },
    profileText: {
      flex: 1,
    },
    name: {
      ...typography.heading,
    },
    email: {
      ...typography.caption,
      marginTop: 2,
    },
    groupLabel: {
      ...typography.small,
      marginBottom: spacing.sm,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.lg,
      marginBottom: spacing.xl,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
    },
    rowText: {
      flex: 1,
    },
    sectionTitle: {
      ...typography.subheading,
      marginBottom: 4,
    },
    sectionHint: {
      ...typography.caption,
      lineHeight: 18,
    },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      marginTop: spacing.md,
      width: 100,
      fontSize: 15,
      color: colors.textPrimary,
    },
  });
