import { Image, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

interface AvatarProps {
  name: string;
  photoUrl?: string | null;
  size?: number;
}

export function Avatar({ name, photoUrl, size = 44 }: AvatarProps) {
  const { colors } = useTheme();
  const dimensionStyle = { width: size, height: size, borderRadius: size / 2 };

  if (photoUrl) {
    return (
      <Image
        source={{ uri: photoUrl }}
        style={[dimensionStyle, { backgroundColor: colors.border }]}
      />
    );
  }

  const initial = name.trim().charAt(0).toLocaleUpperCase('tr') || '?';

  return (
    <View style={[styles.fallback, dimensionStyle, { backgroundColor: colors.primarySoft }]}>
      <Text style={{ fontSize: size * 0.4, fontWeight: '600', color: colors.primary }}>
        {initial}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
