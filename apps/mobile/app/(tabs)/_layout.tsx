import type { ComponentProps } from 'react';
import { router, Tabs } from 'expo-router';
import { Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { spacing } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';

type IconName = keyof typeof Ionicons.glyphMap;

function tabIcon(active: IconName, inactive: IconName) {
  function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
    return (
      <Ionicons
        name={focused ? active : inactive}
        size={22}
        color={color as ComponentProps<typeof Ionicons>['color']}
      />
    );
  }
  return TabIcon;
}

export default function TabsLayout() {
  const { colors } = useTheme();

  return (
    <Tabs
      screenOptions={{
        headerTitleAlign: 'left',
        headerStyle: { backgroundColor: colors.background },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '700', color: colors.textPrimary, fontSize: 24 },
        sceneStyle: { backgroundColor: colors.background },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Doğum günleri',
          tabBarLabel: 'Liste',
          tabBarIcon: tabIcon('list', 'list-outline'),
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Arkadaş ekle"
              hitSlop={12}
              style={{ marginRight: spacing.lg }}
              onPress={() => router.push('/friend/new')}
            >
              <Ionicons name="add" size={28} color={colors.primary} />
            </Pressable>
          ),
        }}
      />
      <Tabs.Screen
        name="calendar"
        options={{ title: 'Takvim', tabBarIcon: tabIcon('calendar', 'calendar-outline') }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: 'Ayarlar', tabBarIcon: tabIcon('settings', 'settings-outline') }}
      />
    </Tabs>
  );
}
