import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Calendar, type DateData } from 'react-native-calendars';
import { format } from 'date-fns';
import { tr } from 'date-fns/locale';
import { parseDateOnly, type Birthday } from '@dogum-gunu/shared';
import { apiClient } from '../../src/api/client';
import { Avatar } from '../../src/components/Avatar';
import { radius, spacing, type Theme } from '../../src/theme/theme';
import { useTheme } from '../../src/theme/ThemeContext';
import '../../src/utils/calendarLocale';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

export default function CalendarScreen() {
  const theme = useTheme();
  const { colors } = theme;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const today = new Date();
  const [visibleMonth, setVisibleMonth] = useState({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
  });
  const [selectedDate, setSelectedDate] = useState(
    toDateKey(today.getFullYear(), today.getMonth() + 1, today.getDate())
  );

  const { data, isLoading, isError } = useQuery({
    queryKey: ['friends'],
    queryFn: async () => {
      const { data } = await apiClient.get<Birthday[]>('/friends');
      return data;
    },
  });

  const markedDates = useMemo(() => {
    if (!data) return {};

    const marks: Record<string, { marked: true; dotColor: string }> = {};
    for (const friend of data) {
      const birth = parseDateOnly(friend.birthDate);
      if (birth.getMonth() + 1 !== visibleMonth.month) continue;

      const key = toDateKey(visibleMonth.year, visibleMonth.month, birth.getDate());
      marks[key] = { marked: true, dotColor: colors.primary };
    }
    return marks;
  }, [data, visibleMonth, colors.primary]);

  const selectedDayFriends = useMemo(() => {
    if (!data) return [];
    const [, monthStr, dayStr] = selectedDate.split('-');
    const month = Number(monthStr);
    const day = Number(dayStr);

    return data.filter((friend) => {
      const birth = parseDateOnly(friend.birthDate);
      return birth.getMonth() + 1 === month && birth.getDate() === day;
    });
  }, [data, selectedDate]);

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
        <Text style={styles.errorText}>Takvim yüklenemedi.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.calendarCard}>
        <Calendar
          key={theme.isDark ? 'dark' : 'light'}
          current={selectedDate}
          onMonthChange={(month: DateData) =>
            setVisibleMonth({ year: month.year, month: month.month })
          }
          onDayPress={(day: DateData) => setSelectedDate(day.dateString)}
          markedDates={{
            ...markedDates,
            [selectedDate]: {
              ...(markedDates[selectedDate] ?? {}),
              selected: true,
              selectedColor: colors.primary,
            },
          }}
          theme={{
            calendarBackground: 'transparent',
            dayTextColor: colors.textPrimary,
            textDisabledColor: colors.border,
            selectedDayTextColor: colors.onPrimary,
            selectedDayBackgroundColor: colors.primary,
            selectedDotColor: colors.onPrimary,
            todayTextColor: colors.primary,
            arrowColor: colors.textPrimary,
            textMonthFontWeight: '600',
            dotColor: colors.primary,
            monthTextColor: colors.textPrimary,
            textSectionTitleColor: colors.textMuted,
          }}
        />
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>
          {format(parseDateOnly(selectedDate), 'd MMMM', { locale: tr })}
        </Text>

        <FlatList
          data={selectedDayFriends}
          keyExtractor={(item) => item.friendId}
          contentContainerStyle={styles.panelList}
          ListEmptyComponent={
            <Text style={styles.emptyText}>Bu gün doğum günü olan yok.</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.friendRow}
              onPress={() =>
                router.push({ pathname: '/friend/[id]', params: { id: item.friendId } })
              }
            >
              <Avatar name={item.name} photoUrl={item.photoUrl} size={38} />
              <Text style={styles.friendName}>{item.name}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          )}
        />
      </View>
    </View>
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
    },
    errorText: {
      color: colors.danger,
    },
    calendarCard: {
      backgroundColor: colors.surface,
      paddingBottom: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    panel: {
      flex: 1,
      padding: spacing.lg,
    },
    panelTitle: {
      ...typography.small,
      marginBottom: spacing.sm,
    },
    panelList: {
      gap: spacing.sm,
      flexGrow: 1,
    },
    emptyText: {
      ...typography.caption,
    },
    friendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      backgroundColor: colors.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
    },
    friendName: {
      ...typography.subheading,
      flex: 1,
    },
  });
