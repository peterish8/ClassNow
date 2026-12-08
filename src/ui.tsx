import React, { createContext, useContext, useEffect, useRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Event, Week, colorFor, dateFrom, formatTime, shift, stamp } from './schedule';

export type ThemeMode = 'dark' | 'light';

const palettes = {
  dark: {
    bg: '#101318',
    surface: '#191E25',
    raised: '#20262F',
    field: '#141920',
    glass: '#1A2028',
    active: '#202C3B',
    border: '#303843',
    line: '#424B58',
    text: '#F1F4F8',
    muted: '#A6AFBB',
    dim: '#76818E',
    accent: '#A9C8FF',
    accentSurface: '#24354A',
    onAccent: '#132033',
    green: '#9ACBB8',
    danger: '#E9A1A9',
    notice: '#DBBD8A',
  },
  light: {
    bg: '#F4F6F9',
    surface: '#FFFFFF',
    raised: '#FFFFFF',
    field: '#FFFFFF',
    glass: '#FFFFFF',
    active: '#E7EFFA',
    border: '#D9E0E8',
    line: '#C7D0DB',
    text: '#1A2028',
    muted: '#657180',
    dim: '#86919F',
    accent: '#3C6FB8',
    accentSurface: '#E3EDF9',
    onAccent: '#FFFFFF',
    green: '#397E68',
    danger: '#A94350',
    notice: '#875E22',
  },
} as const;

export function palette(mode: ThemeMode) {
  return palettes[mode];
}

const ThemeContext = createContext<ThemeMode>('dark');
export const ThemeProvider = ThemeContext.Provider;
export function useThemeMode() {
  return useContext(ThemeContext);
}
export function usePalette() {
  return palette(useThemeMode());
}

export const S = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  input: { borderRadius: 13, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 12, fontSize: 14, minHeight: 48 },
});

export function T({
  children,
  size = 14,
  bold = false,
  display = false,
  color,
  style,
  lines,
}: {
  children: React.ReactNode;
  size?: number;
  bold?: boolean;
  display?: boolean;
  color?: string;
  style?: TextStyle;
  lines?: number;
}) {
  const C = usePalette();
  return (
    <Text
      numberOfLines={lines}
      style={[
        {
          fontFamily: bold || display ? 'ManropeBold' : 'ManropeMedium',
          fontSize: size,
          color: color ?? C.text,
          letterSpacing: display ? -0.6 : 0,
          includeFontPadding: false,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export type IconName = React.ComponentProps<typeof Feather>['name'];
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const C = usePalette();
  return <Feather name={name} size={size} color={color ?? C.text} />;
}

export function Button({
  label,
  icon,
  onPress,
  secondary = false,
  disabled = false,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  const C = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: 50,
          opacity: disabled ? 0.45 : pressed ? 0.92 : 1,
          transform: [{ scale: pressed && !disabled ? 0.98 : 1 }],
          backgroundColor: secondary ? C.surface : C.accent,
          borderWidth: 1,
          borderColor: secondary ? C.border : C.accent,
          borderRadius: 16,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 9,
          paddingHorizontal: 16,
          paddingVertical: 12,
        },
      ]}
    >
      {icon && <Icon name={icon} size={18} color={secondary ? C.text : C.onAccent} />}
      <T bold size={14} color={secondary ? C.text : C.onAccent}>{label}</T>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress }: { name: IconName; label: string; onPress: () => void }) {
  const C = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 14,
        backgroundColor: pressed ? C.raised : C.surface,
        borderWidth: 1,
        borderColor: C.border,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Icon name={name} size={19} />
    </Pressable>
  );
}

export function Glass({ children, active = false, style }: { children: React.ReactNode; active?: boolean; style?: ViewStyle }) {
  const C = usePalette();
  return (
    <View
      style={[
        {
          borderRadius: 18,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: active ? C.accent : C.border,
          backgroundColor: active ? C.active : C.glass,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function DayStrip({
  week,
  selected,
  onSelect,
  today,
}: {
  week: Week;
  selected: string;
  onSelect: (day: string) => void;
  today: string;
}) {
  const C = usePalette();
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return (
    <View style={{ flexDirection: 'row', gap: 3, marginTop: 16, marginBottom: 18 }}>
      {Array.from({ length: 7 }, (_, i) => {
        const day = shift(week.startDate, i);
        const active = day === selected;
        const hasEvents = week.events.some(event => event.date === day);
        return (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={dateFrom(day).toLocaleDateString('en-GB', { weekday: 'long', month: 'long', day: 'numeric' })}
            onPress={() => onSelect(day)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 52,
              borderRadius: 13,
              paddingVertical: 7,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              backgroundColor: active ? C.accentSurface : 'transparent',
              transform: [{ scale: pressed ? 0.96 : 1 }],
            })}
          >
            <T size={10} bold color={active ? C.accent : C.muted}>{labels[i]}</T>
            <T size={16} bold color={active ? C.text : C.text} style={{ fontVariant: ['tabular-nums'] }}>
              {dateFrom(day).getDate()}
            </T>
            <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: hasEvents ? (day === today ? C.accent : C.dim) : 'transparent' }} />
          </Pressable>
        );
      })}
    </View>
  );
}

export function Progress({ value }: { value: number }) {
  const C = usePalette();
  const progress = useRef(new Animated.Value(value)).current;
  useEffect(() => {
    Animated.timing(progress, { toValue: value, duration: 240, useNativeDriver: false }).start();
  }, [progress, value]);
  return (
    <View style={{ height: 4, borderRadius: 4, overflow: 'hidden', backgroundColor: C.line }}>
      <Animated.View style={{ height: '100%', borderRadius: 4, backgroundColor: C.accent, width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'], extrapolate: 'clamp' }) }} />
    </View>
  );
}

function tint(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function EventRow({
  event,
  active = false,
  done = false,
  onPress,
}: {
  event: Event;
  active?: boolean;
  done?: boolean;
  onPress?: () => void;
}) {
  const C = usePalette();
  const color = colorFor(event);
  const content = (
    <View
      style={{
        minHeight: 58,
        borderRadius: 15,
        borderColor: active ? C.accent : C.border,
        borderWidth: 1,
        backgroundColor: active ? C.active : tint(color, 0.11),
        paddingHorizontal: 12,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        opacity: done ? 0.68 : 1,
      }}
    >
      <View style={{ width: 3, alignSelf: 'stretch', borderRadius: 3, backgroundColor: color }} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <T size={14} bold lines={1} style={{ flex: 1 }}>{event.subject}</T>
          <T size={10} color={C.muted} style={{ fontVariant: ['tabular-nums'] }}>{formatTime(event.start)} – {formatTime(event.end)}</T>
        </View>
        {(!!event.faculty || !!event.room) && <T size={12} color={C.muted} lines={1}>{[event.faculty, event.room].filter(Boolean).join(' · ')}</T>}
      </View>
      {active ? <View accessibilityLabel="In progress" style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.accent }} /> : done ? <Icon name="check" size={15} color={C.green} /> : null}
    </View>
  );

  return (
    <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 9, marginBottom: 8 }}>
      <View style={{ width: 54, alignItems: 'flex-end', paddingTop: 14 }}>
        <T size={10} color={C.muted} style={{ fontVariant: ['tabular-nums'] }}>{formatTime(event.start)}</T>
      </View>
      {onPress ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${event.subject}, ${formatTime(event.start)} to ${formatTime(event.end)}`} onPress={onPress} style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.9 : 1, transform: [{ scale: pressed ? 0.99 : 1 }] })}>
          {content}
        </Pressable>
      ) : <View style={{ flex: 1 }}>{content}</View>}
    </View>
  );
}

function NowRule() {
  const C = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, height: 26 }}>
      <View style={{ width: 54, alignItems: 'flex-end' }}><T size={10} bold color={C.accent}>Now</T></View>
      <View style={{ flex: 1, height: 1, backgroundColor: C.accent, opacity: 0.7 }}>
        <View style={{ position: 'absolute', right: -3, top: -3, width: 7, height: 7, borderRadius: 4, backgroundColor: C.accent }} />
      </View>
    </View>
  );
}

export function DayTimeline({
  events,
  now,
  activeId,
  onEventPress,
}: {
  events: Event[];
  now?: number;
  activeId?: string;
  onEventPress?: (event: Event) => void;
}) {
  const markerIndex = now === undefined ? -1 : events.findIndex(event => stamp(event.date, event.start) > now);
  const marker = now === undefined ? -1 : markerIndex < 0 ? events.length : markerIndex;
  return (
    <View>
      {events.map((event, index) => (
        <React.Fragment key={event.id}>
          {marker === index && <NowRule />}
          <EventRow
            event={event}
            active={event.id === activeId}
            done={now !== undefined && stamp(event.date, event.end) <= now}
            onPress={onEventPress ? () => onEventPress(event) : undefined}
          />
        </React.Fragment>
      ))}
      {marker === events.length && <NowRule />}
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const C = usePalette();
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <T bold size={12} color={C.muted} style={{ marginBottom: 6 }}>{label}</T>
      <TextInput
        {...props}
        placeholderTextColor={C.dim}
        style={[S.input, { fontFamily: 'ManropeMedium', color: C.text, backgroundColor: C.field, borderColor: C.border }, props.style]}
      />
    </View>
  );
}
