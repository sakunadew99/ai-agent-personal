import React, { ReactNode } from "react";
import { ActivityIndicator, StyleProp, StyleSheet, Text, TextInput, TextInputProps, TouchableOpacity, View, ViewStyle } from "react-native";

import { bind, initial, mix, tint, type Palette } from "./theme";
import "./i18n";
import { appendSpeech, MicButton } from "./voice";
import { KbScroll } from "./keyboard";

/** Shared colours for all mobile screens. Filled from the saved theme (mode + accent) and updated in place on a switch. */
export const C: Palette = { ...initial() };
bind(C);
export { tint as soft } from "./theme";

/**
 * Design effects, computed when a screen draws (so they follow a theme switch): background gradient, accent gradient,
 * hero card gradient, soft shadow and coloured glow. Native gradients/shadows (React Native 0.88, no extra package).
 */
export const fx = {
  screen: (): ViewStyle => ({ backgroundImage: `linear-gradient(172deg, ${C.bg2} 0%, ${C.bg} 42%, ${C.bg} 100%)` } as ViewStyle),
  accent: (c: string = C.green): ViewStyle => ({ backgroundImage: `linear-gradient(135deg, ${mix(c, "#ffffff", 0.22)} 0%, ${c} 60%, ${mix(c, "#000000", 0.16)} 100%)` } as ViewStyle),
  hero: (c: string = C.green): ViewStyle => ({ backgroundImage: `linear-gradient(150deg, ${mix(C.panel, c, C.dark ? 0.36 : 0.24)} 0%, ${C.panel} 80%)` } as ViewStyle),
  shadow: (lift = 1): ViewStyle => ({ boxShadow: `0px ${Math.round(6 * lift)}px ${Math.round(20 * lift)}px ${C.shadow}` } as ViewStyle),
  glow: (c: string = C.green): ViewStyle => ({ boxShadow: `0px 8px 22px ${c.length === 7 ? `${c}66` : c}` } as ViewStyle),
};

export function Screen({ children, onRefresh }: { children: ReactNode; onRefresh?: () => void }) {
  return <KbScroll contentContainerStyle={u.scroll}>{children}{onRefresh && <View style={{ height: 8 }}/>}</KbScroll>;
}
export function Card({ children, style, accent }: { children: ReactNode; style?: StyleProp<ViewStyle>; accent?: boolean }) {
  return <View style={[u.card, fx.shadow(0.7), accent && [u.cardAccent, fx.hero()], style]}>{children}</View>;
}
export const Kicker = ({ children }: { children: ReactNode }) => <Text style={u.kicker}>{children}</Text>;
export const H1 = ({ children }: { children: ReactNode }) => <Text style={u.h1}>{children}</Text>;
export const H2 = ({ children }: { children: ReactNode }) => <Text style={u.h2}>{children}</Text>;
export const Muted = ({ children, small }: { children: ReactNode; small?: boolean }) => <Text style={small ? u.small : u.muted}>{children}</Text>;
export const Empty = ({ children }: { children: ReactNode }) => <View style={u.empty}><Text style={[u.muted, { textAlign: "center" }]}>{children}</Text></View>;

/** Shared text-box style for screens that draw their own inputs (computed when drawn, so it follows theme changes). */
export const inputStyle = () => ({ color: C.text, backgroundColor: C.panel2, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: C.line, fontSize: 15 }) as const;
/** Shared pill-chip style: outlined, tinted when on. */
export const chip = (on: boolean, color: string = C.green) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99, borderWidth: 1,
  borderColor: on ? color : C.line, backgroundColor: on ? `${color}26` : "transparent" });

export function Btn({ title, onPress, kind = "primary", disabled, busy, style }: { title: string; onPress: () => void; kind?: "primary" | "outline" | "danger" | "link"; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle> }) {
  const s = kind === "primary" ? [u.btnPrimary, fx.accent(), !(disabled || busy) && fx.glow()] : kind === "outline" ? u.btnOutline : kind === "danger" ? u.btnDanger : u.btnLink;
  const t = kind === "primary" ? u.btnPrimaryText : kind === "danger" ? u.btnDangerText : kind === "link" ? u.btnLinkText : u.btnOutlineText;
  return <TouchableOpacity style={[s, (disabled || busy) && { opacity: 0.5 }, style]} onPress={onPress} disabled={disabled || busy} accessibilityRole="button" activeOpacity={0.82}>
    {busy ? <ActivityIndicator color={kind === "primary" ? C.greenDark : C.text}/> : <Text style={t}>{title}</Text>}
  </TouchableOpacity>;
}

/** Text input. `voice` adds a mic button: speak instead of typing (free, uses the phone's speech recognizer). */
export function Field(props: TextInputProps & { label?: string; voice?: boolean }) {
  const { label, style, voice, ...rest } = props;
  const input = <TextInput placeholderTextColor={C.muted} {...rest} style={[u.input, rest.multiline && { minHeight: 84, textAlignVertical: "top" }, voice && { flex: 1 }, style]}/>;
  return <View style={{ gap: 6 }}>{label && <Text style={u.label}>{label}</Text>}
    {voice && rest.onChangeText
      ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{input}<MicButton onText={spoken => rest.onChangeText?.(appendSpeech(String(rest.value ?? ""), spoken))}/></View>
      : input}</View>;
}

export function Chips<T extends string>({ options, value, onChange, labels }: { options: readonly T[]; value: T; onChange: (v: T) => void; labels?: Partial<Record<T, string>> }) {
  return <View style={u.chips}>{options.map(o => <TouchableOpacity key={o} style={[u.chip, value === o && [u.chipOn, fx.accent()]]} onPress={() => onChange(o)} activeOpacity={0.8}>
    <Text style={[u.chipText, value === o && u.chipTextOn]}>{labels?.[o] ?? o.replaceAll("_", " ")}</Text></TouchableOpacity>)}</View>;
}

export function Progress({ value }: { value: number }) {
  return <View style={u.track}><View style={[u.fill, fx.accent(), { width: `${Math.max(0, Math.min(100, value))}%` }]}/></View>;
}

export function Badge({ children, tone = "green" }: { children: ReactNode; tone?: "green" | "amber" | "red" | "muted" }) {
  const c = { green: C.green, amber: C.amber, red: C.red, muted: C.muted }[tone];
  return <Text style={[u.badge, { backgroundColor: tint(c, C.dark ? 0.2 : 0.14), color: tone === "muted" ? C.text2 : c }]}>{children}</Text>;
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[u.row, style]}>{children}</View>;
}

/** A soft round icon "bubble" (emoji on a tinted circle), like the icon chips in modern apps. */
export function IconBubble({ icon, color = C.green, size = 44 }: { icon: string; color?: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2.6, backgroundColor: tint(color, C.dark ? 0.24 : 0.16), alignItems: "center", justifyContent: "center" }}>
    <Text style={{ fontSize: size * 0.48 }}>{icon}</Text></View>;
}

/** Round frosted icon button for headers (back, refresh, bell…). */
export function RoundBtn({ icon, onPress, label, badge }: { icon: string; onPress: () => void; label: string; badge?: number }) {
  return <TouchableOpacity onPress={onPress} accessibilityLabel={label} activeOpacity={0.8} style={[u.round, fx.shadow(0.5)]}>
    <Text style={{ color: C.text, fontSize: 18, fontWeight: "900" }}>{icon}</Text>
    {!!badge && <View style={u.roundBadge}><Text style={{ color: "#fff", fontSize: 9, fontWeight: "900" }}>{badge > 9 ? "9+" : badge}</Text></View>}
  </TouchableOpacity>;
}

/** Circle with your initial (or an emoji) on the accent gradient. */
export function Avatar({ name, size = 42, onPress }: { name: string; size?: number; onPress?: () => void }) {
  const body = <View style={[{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: C.glassLine }, fx.accent(), fx.glow()]}>
    <Text style={{ color: C.greenDark, fontWeight: "900", fontSize: size * 0.42 }}>{(name.trim()[0] || "S").toUpperCase()}</Text></View>;
  return onPress ? <TouchableOpacity onPress={onPress} accessibilityLabel="Settings and profile">{body}</TouchableOpacity> : body;
}

export function niceDate(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
export function money(value: unknown, currency = "USD") {
  const n = Number(value || 0);
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(n); } catch { return `${currency} ${n.toFixed(2)}`; }
}

export const u = StyleSheet.create({
  scroll: { padding: 18, paddingBottom: 130, gap: 16 },
  card: { backgroundColor: C.glass, borderColor: C.glassLine, borderWidth: 1, borderRadius: 26, padding: 18, gap: 10 },
  cardAccent: { borderColor: C.glassLine },
  kicker: { color: C.green, fontSize: 11, letterSpacing: 1.3, fontWeight: "800", opacity: 0.95 },
  h1: { color: C.text, fontSize: 30, fontWeight: "900", letterSpacing: -1, lineHeight: 36 },
  h2: { color: C.text, fontSize: 19, fontWeight: "800", letterSpacing: -0.4 },
  muted: { color: C.muted, fontSize: 13.5, lineHeight: 20 },
  small: { color: C.muted, fontSize: 12, lineHeight: 17 },
  label: { color: C.text2, fontSize: 12, fontWeight: "700", marginLeft: 4 },
  empty: { borderColor: C.glassLine, borderWidth: 1, borderStyle: "dashed", borderRadius: 22, padding: 20, alignItems: "center", backgroundColor: C.glass },
  input: { backgroundColor: C.field, borderColor: C.glassLine, borderWidth: 1, borderRadius: 18, color: C.text, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15 },
  btnPrimary: { borderRadius: 99, minHeight: 52, paddingVertical: 14, paddingHorizontal: 22, alignItems: "center", justifyContent: "center", backgroundColor: C.green },
  btnPrimaryText: { color: C.greenDark, fontWeight: "900", fontSize: 15, letterSpacing: 0.2 },
  btnOutline: { backgroundColor: C.glass, borderColor: C.glassLine, borderWidth: 1, borderRadius: 99, minHeight: 48, paddingVertical: 12, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  btnOutlineText: { color: C.text, fontWeight: "800", fontSize: 14 },
  btnDanger: { backgroundColor: C.glass, borderColor: C.red, borderWidth: 1, borderRadius: 99, minHeight: 48, paddingVertical: 12, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  btnDangerText: { color: C.red, fontWeight: "800" },
  btnLink: { paddingVertical: 8 },
  btnLinkText: { color: C.green, fontWeight: "800", fontSize: 13.5 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { backgroundColor: C.glass, borderColor: C.glassLine, borderWidth: 1, borderRadius: 99, paddingHorizontal: 15, paddingVertical: 9 },
  chipOn: { borderColor: C.green, backgroundColor: C.green },
  chipText: { color: C.text2, fontWeight: "700", fontSize: 13, textTransform: "capitalize" },
  chipTextOn: { color: C.greenDark, fontWeight: "900" },
  track: { height: 10, backgroundColor: C.line, borderRadius: 5, overflow: "hidden" },
  fill: { height: 10, backgroundColor: C.green, borderRadius: 5 },
  badge: { fontSize: 10.5, fontWeight: "800", paddingHorizontal: 9, paddingVertical: 4, borderRadius: 99, overflow: "hidden", textTransform: "capitalize" },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  round: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.glass, borderWidth: 1, borderColor: C.glassLine, alignItems: "center", justifyContent: "center" },
  roundBadge: { position: "absolute", top: -2, right: -2, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 3, backgroundColor: C.red, alignItems: "center", justifyContent: "center" },
});
