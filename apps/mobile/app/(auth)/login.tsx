import { useState, useMemo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../src/auth/AuthContext';
import { Button } from '../../src/components/Button';
import { GoogleSignInCancelledError } from '../../src/auth/googleSignIn';
import { spacing, type Theme } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';

export default function LoginScreen() {
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { signInWithGoogle } = useAuth();
  const [signingIn, setSigningIn] = useState(false);

  async function handleSignIn() {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      if (!(err instanceof GoogleSignInCancelledError)) {
        Alert.alert(
          'Giriş yapılamadı',
          err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.'
        );
      }
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.title}>Doğum Günü Takvimi</Text>
        <Text style={styles.subtitle}>
          Arkadaşlarının doğum günlerini tek yerde tut, yaklaşınca haberin olsun.
        </Text>
      </View>

      <Button
        label="Google ile giriş yap"
        icon="logo-google"
        onPress={handleSignIn}
        loading={signingIn}
      />
    </SafeAreaView>
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
      padding: spacing.xl,
    },
    content: {
      flex: 1,
      justifyContent: 'center',
    },
    title: {
      ...typography.title,
      fontSize: 34,
      lineHeight: 42,
    },
    subtitle: {
      ...typography.body,
      color: colors.textSecondary,
      marginTop: spacing.md,
      lineHeight: 23,
    },
  });
