/**
 * Shared pop-up sheet (one copy instead of seven): a bottom sheet over a dimmed screen, or a full-screen page (full).
 * Keyboard-aware scrolling, ✕ to close, Android back closes it too. Styles are computed when drawn, so they follow the theme.
 */
import React from "react";
import { KeyboardAvoidingView, Modal, Text, TouchableOpacity, View } from "react-native";
import { KbScroll } from "./keyboard";
import { C } from "./ui";

export function Sheet({ title, onClose, children, full = false }: { title: string; onClose: () => void; children: React.ReactNode; full?: boolean }) {
  if (full) {
    return <Modal visible animationType="slide" onRequestClose={onClose}><KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", padding: 14, borderBottomColor: C.line, borderBottomWidth: 1 }}>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Close" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: C.panel2, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: C.text, fontSize: 18 }}>✕</Text></TouchableOpacity>
          <Text style={{ color: C.text, fontSize: 18, fontWeight: "900", marginLeft: 12, flex: 1 }} numberOfLines={1}>{title}</Text></View>
        <KbScroll contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">{children}</KbScroll>
      </View></KeyboardAvoidingView></Modal>;
  }
  return <Modal visible animationType="slide" transparent onRequestClose={onClose}><KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <View style={{ flex: 1, backgroundColor: "#000a", justifyContent: "flex-end" }}>
      <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: "94%", borderTopWidth: 1, borderColor: C.line }}>
        <View style={{ alignItems: "center", paddingTop: 8 }}><View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }}/></View>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingVertical: 10 }}>
          <Text style={{ color: C.text, fontSize: 20, fontWeight: "900", flex: 1 }} numberOfLines={1}>{title}</Text>
          <TouchableOpacity onPress={onClose} accessibilityLabel="Close"><Text style={{ color: C.muted, fontSize: 22 }}>✕</Text></TouchableOpacity></View>
        <KbScroll contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 12, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">{children}</KbScroll>
      </View></View></KeyboardAvoidingView></Modal>;
}
