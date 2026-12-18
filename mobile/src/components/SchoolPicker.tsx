import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useColors } from '../context/ThemeContext';
import { radius, spacing } from '../theme';
import type { Colors } from '../theme';
import type { School } from '../api/types';

interface Props {
  schools: School[];
  value: string;
  onChange: (schoolId: string) => void;
  loading?: boolean;
  disabled?: boolean;
  label?: string;
}

export default function SchoolPicker({
  schools,
  value,
  onChange,
  loading = false,
  disabled = false,
  label = 'School',
}: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  const selected = schools.find((school) => school._id === value);
  const isDisabled = disabled || loading || schools.length === 0;

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: isDisabled }}
        disabled={isDisabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.select, pressed && styles.pressed]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Text style={[styles.selectText, !selected && styles.placeholder]}>
            {selected?.name || (schools.length ? 'Choose your school' : 'No schools available')}
          </Text>
        )}
        <Text style={styles.chevron}>⌄</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.modal} onPress={(event) => event.stopPropagation()}>
            <Text style={styles.modalTitle}>Select your school</Text>
            <FlatList
              data={schools}
              keyExtractor={(item) => item._id}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    onChange(item._id);
                    setOpen(false);
                  }}
                  style={[styles.option, item._id === value && styles.optionSelected]}
                >
                  <Text style={[styles.optionText, item._id === value && styles.optionTextSelected]}>
                    {item.name}
                  </Text>
                </Pressable>
              )}
            />
            <Pressable onPress={() => setOpen(false)} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { marginBottom: spacing.lg },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      marginBottom: spacing.sm,
    },
    select: {
      minHeight: 52,
      paddingHorizontal: spacing.lg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.card,
    },
    pressed: { opacity: 0.75 },
    selectText: { color: colors.text, fontSize: 16, flex: 1 },
    placeholder: { color: colors.textLight },
    chevron: { color: colors.textMuted, fontSize: 20, marginLeft: spacing.md },
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: spacing.xl,
      backgroundColor: 'rgba(17,24,39,0.45)',
    },
    modal: {
      width: '100%',
      maxWidth: 440,
      maxHeight: '75%',
      padding: spacing.xl,
      backgroundColor: colors.card,
      borderRadius: radius.lg,
    },
    modalTitle: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: spacing.md },
    option: {
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    optionSelected: { backgroundColor: colors.primaryLight },
    optionText: { color: colors.text, fontSize: 15 },
    optionTextSelected: { color: colors.primary, fontWeight: '700' },
    cancel: { alignSelf: 'flex-end', padding: spacing.md, marginTop: spacing.sm },
    cancelText: { color: colors.primary, fontWeight: '700', fontSize: 15 },
  });
