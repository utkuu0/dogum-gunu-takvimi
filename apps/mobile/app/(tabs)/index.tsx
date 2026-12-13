import { useMemo } from 'react';
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import { parseDateOnly, type Birthday } from '@dogum-gunu/shared';
import { apiClient } from '../../src/api/client';
import { Avatar } from '../../src/components/Avatar';
import { Button } from '../../src/components/Button';
import { spacing, type Theme } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';

function groupByProximity(list: Birthday[]) {
  const groups = [
    { title: 'Bugün', min: 0, max: 0 },
    { title: 'Bu hafta', min: 1, max: 7 },
    { title: 'Bu ay', min: 8, max: 30 },
    { title: 'Daha sonra', min: 31, max: Infinity },
  ];
  return groups
    .map(({ title, min, max }) => ({
      title,
      data: list.filter((item) => item.daysUntil >= min && item.daysUntil <= max),
    }))
    .filter((section) => section.data.length > 0);
}

export default function UpcomingBirthdaysScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const { data, isLoading, isError, refetch, isRefetching } = useQuery({
    queryKey: ['friends'],
    queryFn: async () => {
      const { data } = await apiClient.get<Birthday[]>('/friends');
      return data;
    },
  });

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Doğum günleri yüklenemedi.</Text>
        <Button label="Tekrar dene" variant="secondary" onPress={() => refetch()} />
      </View>
    );
  }

  return (
    <SectionList
      style={styles.container}
      sections={groupByProximity(data ?? [])}
      keyExtractor={(item) => item.friendId}
      onRefresh={refetch}
      refreshing={isRefetching}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={data?.length ? styles.list : styles.emptyList}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.emptyTitle}>Henüz kimse yok</Text>
          <Text style={styles.emptyText}>
            Bir arkadaşını ekle, doğum günü yaklaşınca haber verelim.
          </Text>
          <Button label="Arkadaş ekle" onPress={() => router.push('/friend/new')} />
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text style={styles.sectionTitle}>{section.title}</Text>
      )}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      renderItem={({ item }) => {
        const isToday = item.daysUntil === 0;
        const formattedDate = format(parseDateOnly(item.birthDate), 'd MMMM', { locale: tr });

        return (
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            onPress={() => router.push({ pathname: '/friend/[id]', params: { id: item.friendId } })}
          >
            <Avatar name={item.name} photoUrl={item.photoUrl} />
            <View style={styles.rowText}>
              <Text style={styles.name} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.meta} numberOfLines={1}>
                {formattedDate} · {item.turningAge} yaş
              </Text>
            </View>
            <Text style={[styles.days, isToday && styles.daysToday]}>
              {isToday ? 'Bugün' : `${item.daysUntil} gün`}
            </Text>
          </Pressable>
        );
      }}
    />
  );
}

const createStyles = ({ colors, typography }: Theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
      gap: spacing.md,
    },
    list: {
      paddingBottom: spacing.xxl,
    },
    emptyList: {
      flexGrow: 1,
    },
    sectionTitle: {
      ...typography.small,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.xl,
      paddingBottom: spacing.sm,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      backgroundColor: colors.surface,
    },
    rowPressed: {
      backgroundColor: colors.primarySoft,
    },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.border,
    },
    rowText: {
      flex: 1,
    },
    name: {
      ...typography.subheading,
    },
    meta: {
      ...typography.caption,
      marginTop: 2,
    },
    days: {
      ...typography.caption,
    },
    daysToday: {
      color: colors.primary,
      fontWeight: '700',
    },
    emptyTitle: {
      ...typography.heading,
    },
    emptyText: {
      ...typography.caption,
      textAlign: 'center',
    },
    errorText: {
      color: colors.danger,
    },
  });
