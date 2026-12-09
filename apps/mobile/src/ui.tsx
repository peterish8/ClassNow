import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Event, Week, clock, colorFor, dateFrom, formatTime, shift, stamp } from './schedule';

export type ThemeMode = 'dark' | 'light';

/*
 * Direction: a glance between classes. Graphite cards with a lit top edge; progress is drawn
 * as glass bars that run from graphite into blue (the AI-testing hiring dashboard recipe).
 * Blue means "done" or "now" and nothing else. Subject colours stay as small data marks.
 */
const palettes = {
  dark: {
    bg: '#0A0A0B',
    surface: '#141517',
    raised: '#1E1F22',
    field: '#111214',
    glass: '#141517',
    sheet: '#101113',
    active: '#16191F',
    edgeTop: 'rgba(255,255,255,0.11)',
    border: 'rgba(255,255,255,0.07)',
    line: '#232428',
    pending: '#34363B',
    outline: '#FFFFFF',
    text: '#FFFFFF',
    muted: '#A9ABAE',
    dim: '#76787D',
    accent: '#4C8DFF',
    accentSurface: 'rgba(76,141,255,0.18)',
    onAccent: '#FFFFFF',
    green: '#4C8DFF',
    danger: '#FF6B6B',
    notice: '#FFC861',
    scrim: 'rgba(0,0,0,0.72)',
  },
  light: {
    bg: '#F2F2F4',
    surface: '#FFFFFF',
    raised: '#E8E8EB',
    field: '#FFFFFF',
    glass: '#FFFFFF',
    sheet: '#FFFFFF',
    active: '#FFFFFF',
    edgeTop: 'rgba(0,0,0,0.04)',
    border: 'rgba(0,0,0,0.06)',
    line: '#E3E3E7',
    pending: '#C7C7CC',
    outline: '#000000',
    text: '#000000',
    muted: '#5C5C63',
    dim: '#8E8E93',
    accent: '#1E66F5',
    accentSurface: 'rgba(30,102,245,0.12)',
    onAccent: '#FFFFFF',
    green: '#1E66F5',
    danger: '#D33A3A',
    notice: '#9A6400',
    scrim: 'rgba(0,0,0,0.35)',
  },
} as const;

export type Palette = (typeof palettes)[ThemeMode];

export function palette(mode: ThemeMode): Palette {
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

/** True when the user asked Android to reduce motion; every animation here respects it. */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduced(value); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { alive = false; sub.remove(); };
  }, []);
  return reduced;
}

export function rgba(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

export const S = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  input: { borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, minHeight: 48 },
  num: { fontVariant: ['tabular-nums'] },
});

export function T({
  children,
  size = 14,
  bold = false,
  display = false,
  color,
  style,
  lines,
  selectable,
}: {
  children: React.ReactNode;
  selectable?: boolean;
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
      selectable={selectable}
      numberOfLines={lines}
      style={[
        {
          fontFamily: bold || display ? 'ManropeSemiBold' : 'ManropeMedium',
          fontSize: size,
          color: color ?? C.text,
          letterSpacing: display && size >= 20 ? -size * 0.025 : 0,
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

/** Flat solid surface. The transparent outline lets selected and flagged states draw a ring. */
export function glassStyle(C: Palette, radius = 22, strong = false): ViewStyle {
  const dark = C.bg === palettes.dark.bg;
  return {
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: C.border,
    borderTopColor: C.edgeTop,
    backgroundColor: strong ? C.surface : C.glass,
    // A faint sheen and a lit top edge, as on the dashboard's glass pill.
    ...(dark && {
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)',
    }),
  };
}


/** Pressable that settles back with a short native-driver spring, instead of a style swap. */
export function Press({
  children,
  onPress,
  disabled,
  style,
  accessibilityLabel,
  accessibilityRole = 'button',
  accessibilityState,
  scaleTo = 0.97,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'switch' | 'checkbox' | 'tab';
  accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
  scaleTo?: number;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  const to = (value: number) => {
    if (reduced) return;
    Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 40, bounciness: 0 }).start();
  };
  // Sizing that decides the touch target's place in its parent goes on the Pressable;
  // otherwise `flex: 1` would only stretch the inner view and rows would not fill.
  const flat = StyleSheet.flatten(style) ?? {};
  const { flex, flexGrow, flexShrink, flexBasis, alignSelf, width, margin, marginTop, marginBottom, marginLeft, marginRight, marginHorizontal, marginVertical, ...inner } = flat;
  const outer = { flex, flexGrow, flexShrink, flexBasis, alignSelf, width, margin, marginTop, marginBottom, marginLeft, marginRight, marginHorizontal, marginVertical };
  return (
    <Pressable
      style={outer}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, ...accessibilityState }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => to(scaleTo)}
      onPressOut={() => to(1)}
    >
      <Animated.View style={[inner, width !== undefined || flex !== undefined ? { width: '100%', flexGrow: 1 } : null, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

export function Button({
  label,
  icon,
  onPress,
  secondary = false,
  quiet = false,
  tone,
  disabled = false,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  secondary?: boolean;
  quiet?: boolean;
  /** Text colour for a quiet button, e.g. the danger colour for destructive actions. */
  tone?: string;
  disabled?: boolean;
}) {
  const C = usePalette();
  const fill: ViewStyle = quiet
    ? { backgroundColor: 'transparent' }
    : secondary
      ? glassStyle(C, 16)
      : { backgroundColor: C.accent, borderRadius: 16 };
  const ink = quiet ? tone ?? C.accent : secondary ? C.text : C.onAccent;
  return (
    <Press
      disabled={disabled}
      onPress={onPress}
      accessibilityLabel={label}
      style={[{
        minHeight: quiet ? 44 : 52,
        borderRadius: 16,
        opacity: disabled ? 0.4 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 16,
      }, fill]}
    >
      {icon && <Icon name={icon} size={18} color={ink} />}
      <T bold size={15} color={ink}>{label}</T>
    </Press>
  );
}

export function IconButton({ name, label, onPress }: { name: IconName; label: string; onPress: () => void }) {
  const C = usePalette();
  return (
    <Press accessibilityLabel={label} onPress={onPress} scaleTo={0.92} style={[glassStyle(C, 22), { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }]}>
      <Icon name={name} size={19} />
    </Press>
  );
}

export function Glass({ children, active = false, strong = false, style }: { children: React.ReactNode; active?: boolean; strong?: boolean; style?: ViewStyle }) {
  const C = usePalette();
  return (
    <View style={[glassStyle(C, 22, strong), { overflow: 'hidden' }, active && { backgroundColor: C.active, borderColor: rgba(C.accent, 0.22), borderTopColor: rgba(C.accent, 0.45) }, style]}>
      {children}
    </View>
  );
}

/** Page entrance: a short rise and fade on the native thread. */
export function FadeIn({ children, delay = 0, style }: { children: React.ReactNode; delay?: number; style?: ViewStyle }) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: reduced ? 0 : 260,
      delay: reduced ? 0 : delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [progress, delay, reduced]);
  return (
    <Animated.View style={[style, { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/** Sliding selection pill shared by the day strip and segmented controls. */
function useSlider(index: number, count: number, width: number) {
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    if (!width || index < 0) return;
    const target = (width / count) * index;
    if (first.current || reduced) {
      x.setValue(target);
      first.current = false;
      return;
    }
    Animated.spring(x, { toValue: target, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
  }, [index, count, width, reduced, x]);
  return x;
}

export function Segmented<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange: (value: V) => void }) {
  const C = usePalette();
  const [width, setWidth] = useState(0);
  const index = options.findIndex(option => option.value === value);
  const inner = Math.max(0, width - 8);
  const x = useSlider(index, options.length, inner);
  return (
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={[glassStyle(C, 18), { flexDirection: 'row', padding: 4 }]}>
      {!!inner && index >= 0 && (
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 4, bottom: 4, left: 4, width: inner / options.length, borderRadius: 14, backgroundColor: C.raised, transform: [{ translateX: x }] }} />
      )}
      {options.map(option => (
        <Pressable
          key={option.value}
          accessibilityRole="tab"
          accessibilityState={{ selected: option.value === value }}
          onPress={() => onChange(option.value)}
          style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' }}
        >
          <T bold size={14} color={option.value === value ? C.text : C.muted}>{option.label}</T>
        </Pressable>
      ))}
    </View>
  );
}

export function Switch({ value, onChange, label, disabled = false }: { value: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  const C = usePalette();
  const reduced = useReducedMotion();
  const x = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { x.setValue(value ? 1 : 0); return; }
    Animated.spring(x, { toValue: value ? 1 : 0, useNativeDriver: true, speed: 22, bounciness: 3 }).start();
  }, [value, reduced, x]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={onChange}
      hitSlop={8}
      style={{ opacity: disabled ? 0.4 : 1, width: 50, height: 30, borderRadius: 15, padding: 3, justifyContent: 'center', backgroundColor: value ? C.accent : C.line }}
    >
      <Animated.View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: value ? C.onAccent : C.muted, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }] }} />
    </Pressable>
  );
}

/** The signature: a day drawn as its classes, each a segment in the subject's colour. */
export function DaySegments({ events, now, height = 12, gap = 4 }: { events: Event[]; now?: number; height?: number; gap?: number }) {
  if (!events.length) return <GlassTrack height={height} />;
  const total = events.reduce((sum, event) => sum + Math.max(1, stamp(event.date, event.end) - stamp(event.date, event.start)), 0);
  return (
    <View style={{ flexDirection: 'row', gap, height }}>
      {events.map(event => {
        const start = stamp(event.date, event.start);
        const end = stamp(event.date, event.end);
        const share = Math.max(1, end - start) / total;
        const fill = now === undefined ? 1 : now >= end ? 1 : now <= start ? 0 : (now - start) / (end - start);
        return (
          <GlassTrack key={event.id} height={height} style={{ flex: share }}>
            {fill > 0 && <GlassFill height={height} style={{ width: `${Math.round(fill * 100)}%` }} />}
          </GlassTrack>
        );
      })}
    </View>
  );
}

export function DayStrip({
  week,
  selected,
  onSelect,
  today,
  now,
  checked,
}: {
  week: Week;
  selected: string;
  onSelect: (day: string) => void;
  today: string;
  /** Days the user confirmed during review; overrides the time-based tick. */
  checked?: string[];
  /** When given, days whose classes have all ended get a blue tick. */
  now?: number;
}) {
  const C = usePalette();
  const labels = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const days = Array.from({ length: 7 }, (_, i) => shift(week.startDate, i));
  return (
    <View style={{ flexDirection: 'row', gap: 6, marginTop: 20, marginBottom: 24 }}>
      {days.map((day, i) => {
        const active = day === selected;
        const isToday = day === today;
        const events = week.events.filter(event => event.date === day);
        const finished = checked ? checked.includes(day) : now !== undefined && events.length > 0 && events.every(event => stamp(event.date, event.end) <= now);
        const ink = active ? C.onAccent : C.text;
        return (
          <Press
            key={day}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${dateFrom(day).toLocaleDateString('en-GB', { weekday: 'long', month: 'long', day: 'numeric' })}${finished ? ', done' : ''}`}
            onPress={() => onSelect(day)}
            scaleTo={0.94}
            style={[glassStyle(C, 18, true), {
              flex: 1,
              height: 78,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }, isToday && !active && { borderColor: rgba(C.accent, 0.35), borderTopColor: rgba(C.accent, 0.5) },
              active && { backgroundColor: C.accent, borderColor: C.accent, borderTopColor: 'rgba(255,255,255,0.35)' }]}
          >
            <T size={12} color={active ? ink : C.muted}>{labels[i]}</T>
            <T size={18} bold color={ink} style={S.num}>{dateFrom(day).getDate()}</T>
            <View style={{ height: 14, alignItems: 'center', justifyContent: 'center' }}>
              {finished ? (
                <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: active ? C.onAccent : C.accent, alignItems: 'center', justifyContent: 'center' }}>
                  <Feather name="check" size={9} color={active ? C.accent : C.onAccent} />
                </View>
              ) : events.length ? (
                <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: active ? C.onAccent : C.dim }} />
              ) : null}
            </View>
          </Press>
        );
      })}
    </View>
  );
}

const RUN_BLUE = '#16202f 0%, #1c2d49 45%, #2f62b8 80%, #4d8fef 100%';
const BAR_LIGHT = 'linear-gradient(180deg, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0) 45%, rgba(0,0,0,0.25) 100%)';

/** Recessed graphite track, as on the dashboard's score bars. */
export function GlassTrack({ height = 12, children, style }: { height?: number; children?: React.ReactNode; style?: ViewStyle }) {
  const C = usePalette();
  const dark = C.bg === palettes.dark.bg;
  return (
    <View style={[{ height, borderRadius: height, backgroundColor: dark ? '#08090B' : C.line, boxShadow: dark ? 'inset 0 1px 2px rgba(0,0,0,0.6), 0 1px 0 rgba(255,255,255,0.04)' : undefined }, style]}>
      {children}
    </View>
  );
}

/** Glass fill: graphite easing into blue, lit along the top edge, with a gloss strip. */
export function GlassFill({ height = 12, style }: { height?: number; style?: ViewStyle }) {
  return (
    <View style={[{
      height: '100%',
      borderRadius: height,
      borderWidth: 1,
      borderColor: '#0e2147',
      overflow: 'hidden',
      experimental_backgroundImage: `${BAR_LIGHT}, linear-gradient(90deg, ${RUN_BLUE})`,
      boxShadow: '0 4px 12px -6px rgba(0,0,0,0.7)',
    }, style]}>
      {height >= 8 && (
        <View style={{ position: 'absolute', top: 1, left: 5, right: 5, height: '42%', borderRadius: height, experimental_backgroundImage: 'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 100%)' }} />
      )}
    </View>
  );
}

/** A whole glass bar, filled to `value` (0–1). */
export function GlassBar({ value, height = 12 }: { value: number; height?: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <GlassTrack height={height}>
      {v > 0 && <GlassFill height={height} style={{ width: `${Math.max(v * 100, (height / 3))}%` }} />}
    </GlassTrack>
  );
}

export function Progress({ value }: { value: number }) {
  return <GlassBar value={value} height={8} />;
}

export function EventRow({
  event,
  active = false,
  done = false,
  flagged = false,
  onPress,
}: {
  event: Event;
  active?: boolean;
  done?: boolean;
  flagged?: boolean;
  onPress?: () => void;
}) {
  const C = usePalette();
  const color = colorFor(event);
  const content = (
    <View
      style={[
        glassStyle(C, 18),
        {
          minHeight: 64,
          paddingLeft: 14,
          paddingRight: 14,
          paddingVertical: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          opacity: done ? 0.55 : 1,
        },
        active && { backgroundColor: rgba(color, 0.16), borderColor: rgba(color, 0.22), borderTopColor: rgba(color, 0.5) },
        flagged && { borderColor: rgba(C.notice, 0.4), borderTopColor: rgba(C.notice, 0.6) },
      ]}
    >
      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: color }} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <T size={15} bold lines={1}>{event.subject}</T>
        <T size={12} color={C.muted} lines={1} style={S.num}>
          {[`${formatTime(event.start)} – ${formatTime(event.end)}`, event.faculty, event.room].filter(Boolean).join('  ·  ')}
        </T>
      </View>
      {flagged ? <Icon name="alert-circle" size={16} color={C.notice} /> : active ? <T size={11} bold color={C.accent}>Now</T> : done ? <Icon name="check" size={15} color={C.dim} /> : null}
    </View>
  );

  return (
    <View style={{ marginBottom: 8 }}>
      {onPress ? (
        <Press accessibilityLabel={`Edit ${event.subject}, ${formatTime(event.start)} to ${formatTime(event.end)}`} onPress={onPress} scaleTo={0.985}>
          {content}
        </Press>
      ) : content}
    </View>
  );
}

function NowRule({ now }: { now: number }) {
  const C = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 24, marginBottom: 4 }}>
      <T size={11} bold color={C.accent} style={S.num}>{clock(now)}</T>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth * 2, backgroundColor: rgba(C.accent, 0.6) }} />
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
  const marker = now === undefined || activeId ? -1 : markerIndex < 0 ? events.length : markerIndex;
  return (
    <View>
      {events.map((event, index) => (
        <React.Fragment key={event.id}>
          {marker === index && now !== undefined && <NowRule now={now} />}
          <EventRow
            event={event}
            active={event.id === activeId}
            done={now !== undefined && stamp(event.date, event.end) <= now}
            onPress={onEventPress ? () => onEventPress(event) : undefined}
          />
        </React.Fragment>
      ))}
      {marker === events.length && now !== undefined && <NowRule now={now} />}
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const C = usePalette();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <T bold size={12} color={C.muted} style={{ marginBottom: 8 }}>{label}</T>
      <TextInput
        {...props}
        onFocus={event => { setFocused(true); props.onFocus?.(event); }}
        onBlur={event => { setFocused(false); props.onBlur?.(event); }}
        placeholderTextColor={C.dim}
        selectionColor={C.accent}
        style={[
          S.input,
          { fontFamily: 'ManropeMedium', color: C.text, backgroundColor: C.field, borderColor: focused ? rgba(C.accent, 0.7) : C.border, borderTopColor: focused ? rgba(C.accent, 0.7) : C.edgeTop },
          props.style,
        ]}
      />
    </View>
  );
}

export function SectionTitle({ children, detail, style }: { children: React.ReactNode; detail?: string; style?: ViewStyle }) {
  const C = usePalette();
  return (
    <View style={[S.between, { marginBottom: 12 }, style]}>
      <T display size={19}>{children}</T>
      {!!detail && <T size={12} color={C.muted} style={S.num}>{detail}</T>}
    </View>
  );
}

/** How the ongoing class notification looks, drawn from the same data the phone will post. */
export function NotificationPreview({ title, body, ends, next }: { title: string; body: string; ends: string; next?: string }) {
  const C = usePalette();
  return (
    <View style={[glassStyle(C, 20, true), { padding: 14, gap: 6 }]}>
      <View style={S.row}>
        <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="clock" size={11} color={C.onAccent} />
        </View>
        <T size={11} color={C.muted} style={{ flex: 1 }}>ClassNow · In class</T>
        <T size={11} color={C.muted} style={S.num}>{ends}</T>
      </View>
      <T bold size={15} lines={1}>{title}</T>
      <T size={13} color={C.muted} lines={2}>{body}{next ? `\n${next}` : ''}</T>
      <T bold size={12} color={C.accent} style={{ marginTop: 4 }}>Hide for 10 min</T>
    </View>
  );
}
