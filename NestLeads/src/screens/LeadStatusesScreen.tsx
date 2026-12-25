import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  StatusBar,
  ScrollView,
  Alert,
  Switch,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';

import { settingsAPI } from '../services/api';
import {
  categories,
  COLOR_PRESETS,
  setCustomLeadStatuses,
  CustomLeadStatus,
} from '../constants/statusConstants';

const NB_SHADOW = {
  shadowColor: '#000',
  shadowOpacity: 1,
  shadowRadius: 0,
  shadowOffset: { width: 4, height: 4 },
  elevation: 4,
};

const EXTENDABLE_CATEGORIES = [
  'New Lead',
  'Discussion/Requirement',
  'Quotation',
];

export default function LeadStatusesScreen({ navigation }: any) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [groups, setGroups] = useState<string[]>([]);
  // Only the account owner may change the pipeline; the server ignores it from anyone else.
  const [isOwner, setIsOwner] = useState(true);
  const [customStatuses, setLocalCustomStatuses] = useState<CustomLeadStatus[]>(
    [],
  );

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await settingsAPI.get();
      const list = res.data?.customLeadStatuses || [];
      setLocalCustomStatuses(list);
      setGroups(res.data?.customLeadCategories || []);
      setIsOwner(!!(res as any).isOwner);
      setCustomLeadStatuses(list, res.data?.customLeadCategories || [], res.data?.hiddenLeadStatuses || []);
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addStatus = (category: string, preset: Partial<CustomLeadStatus> = {}) => {
    const tempValue = `NEW_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setLocalCustomStatuses(prev => [
      ...prev,
      {
        value: tempValue,
        category,
        label: 'New Stage',
        colorKey: 'slate',
        order: prev.filter(s => s.category === category).length,
        ...preset,
      },
    ]);
  };

  const updateStatus = (value: string, patch: Partial<CustomLeadStatus>) => {
    setLocalCustomStatuses(prev =>
      prev.map(s => (s.value === value ? { ...s, ...patch } : s)),
    );
  };

  const removeStatus = (value: string) => {
    Alert.alert(
      'Remove Stage',
      'Remove this custom stage? Leads currently on it will keep showing it, but it will no longer appear in the pipeline.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            setLocalCustomStatuses(prev => prev.filter(s => s.value !== value));
          },
        },
      ],
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await settingsAPI.update({
        customLeadStatuses: customStatuses,
      });
      const saved = res.data?.customLeadStatuses || [];
      setLocalCustomStatuses(saved);
      setCustomLeadStatuses(saved);
      Alert.alert('Saved', 'Lead statuses updated.');
    } catch (e: any) {
      Alert.alert('Error', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      <ScreenHeader icon="pricetag-outline" title="Lead Statuses" onBack={() => navigation.goBack()} right={
          <>
        <TouchableOpacity
          style={[styles.saveBtn, !isOwner && { opacity: 0.4 }]}
          onPress={handleSave}
          disabled={saving || !isOwner}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.saveBtnText}>Save</Text>
          )}
        </TouchableOpacity>
          </>
        } />

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#024BAB" />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: insets.bottom + 32 },
          ]}
        >
          <View style={styles.noteBox}>
            <Icon name="pricetag-outline" size={16} color="#024BAB" />
            <Text style={styles.noteText}>
              {isOwner
                ? 'Add your own stages, like "Not Picked". They show as a button when you change a lead\'s status. Press Save when done.'
                : 'Only the account owner can change these stages.'}
            </Text>
          </View>

          {[...EXTENDABLE_CATEGORIES, ...groups].map(cat => {
            const stagesInCat = customStatuses.filter(s => s.category === cat);
            return (
              <View key={cat} style={styles.categoryBlock}>
                <Text style={styles.categoryTitle}>{cat}</Text>
                {!groups.includes(cat) && <Text style={styles.categoryFixed}>
                  Fixed stages:{' '}
                  {categories[cat]
                    ?.filter(v => !stagesInCat.some(s => s.value === v))
                    .join(', ')}
                </Text>}

                {stagesInCat.map(s => {
                  const selectedPreset =
                    COLOR_PRESETS.find(p => p.name === s.colorKey) ||
                    COLOR_PRESETS[0];
                  return (
                    <View key={s.value} style={styles.stageCard}>
                      <TextInput
                        style={styles.stageInput}
                        value={s.label}
                        onChangeText={v => updateStatus(s.value, { label: v })}
                        placeholder="Stage name"
                        placeholderTextColor="#94a3b8"
                        maxLength={40}
                      />
                      <View style={styles.colorRow}>
                        {COLOR_PRESETS.map(preset => (
                          <TouchableOpacity
                            key={preset.name}
                            onPress={() =>
                              updateStatus(s.value, { colorKey: preset.name })
                            }
                            style={[
                              styles.colorSwatch,
                              {
                                backgroundColor: preset.colors.bg,
                                borderColor: preset.colors.border,
                              },
                              selectedPreset.name === preset.name &&
                                styles.colorSwatchActive,
                            ]}
                          />
                        ))}
                        <TouchableOpacity
                          style={styles.removeBtn}
                          onPress={() => removeStatus(s.value)}
                        >
                          <Icon
                            name="trash-outline"
                            size={16}
                            color="#EF4444"
                          />
                        </TouchableOpacity>
                      </View>
                      <View style={styles.ruleRow}>
                        <Text style={styles.ruleText}>Remarks required</Text>
                        <Switch
                          value={s.requireRemarks !== false}
                          onValueChange={v => updateStatus(s.value, { requireRemarks: v })}
                        />
                      </View>
                      <View style={styles.ruleRow}>
                        <Text style={styles.ruleText}>Follow-up date required</Text>
                        <Switch
                          value={s.requireFollowUp !== false}
                          onValueChange={v => updateStatus(s.value, { requireFollowUp: v })}
                        />
                      </View>
                      {s.requireFollowUp !== false && (
                        <View style={styles.ruleRow}>
                          <Text style={styles.ruleText}>Suggest follow-up after (days)</Text>
                          <TextInput
                            style={styles.daysInput}
                            keyboardType="number-pad"
                            maxLength={2}
                            value={String(s.autoFollowUpDays || 0)}
                            onChangeText={v => updateStatus(s.value, { autoFollowUpDays: Math.min(90, Number(v) || 0) })}
                          />
                        </View>
                      )}
                    </View>
                  );
                })}

                <TouchableOpacity
                  style={styles.addStageBtn}
                  onPress={() => addStatus(cat)}
                >
                  <Icon name="add" size={14} color="#024BAB" />
                  <Text style={styles.addStageBtnText}>Add Stage to {cat}</Text>
                </TouchableOpacity>
                {!stagesInCat.some(s => /not\s*pick/i.test(s.label)) && (
                  <TouchableOpacity
                    style={styles.addStageBtn}
                    onPress={() =>
                      addStatus(cat, {
                        label: 'Not Picked',
                        colorKey: 'red',
                        requireRemarks: false,
                        requireFollowUp: true,
                        autoFollowUpDays: 1,
                      })
                    }
                  >
                    <Icon name="call-outline" size={14} color="#024BAB" />
                    <Text style={styles.addStageBtnText}>Add "Not Picked" (call again next day)</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  header: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '500', color: '#000' },
  saveBtn: {
    backgroundColor: '#024BAB',
    borderWidth: 2,
    borderRadius: 8,
    borderRightWidth: 5,
    borderBottomWidth: 5,
    borderRightColor: '#0A0A0A',
    borderBottomColor: '#0A0A0A',
    borderColor: '#000',
    paddingHorizontal: 16,
    paddingVertical: 8,
    minWidth: 64,
    alignItems: 'center',
  },
  saveBtnText: { fontSize: 12, fontWeight: '500', color: '#fff' },
  divider: { height: 2, backgroundColor: '#000' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16, gap: 16 },
  noteBox: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#024BAB',
    backgroundColor: '#eff6ff',
    padding: 12,
  },
  noteText: { flex: 1, fontSize: 11, color: '#1e3a8a', lineHeight: 15 },
  categoryBlock: { gap: 8 },
  categoryTitle: {
    fontSize: 12,
    fontWeight: '500',
    color: '#000',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  categoryFixed: { fontSize: 10, color: '#94a3b8', marginBottom: 4 },
  stageCard: {
    backgroundColor: '#fff',
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    padding: 10,
    gap: 8,
    ...NB_SHADOW,
  },
  stageInput: {
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#000',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#000',
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  colorSwatch: { width: 22, height: 22, borderWidth: 2 },
  colorSwatchActive: { borderColor: '#024BAB', borderWidth: 3 },
  removeBtn: {
    marginLeft: 'auto' as any,
    width: 30,
    height: 30,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ruleText: { fontSize: 12, color: '#000' },
  daysInput: { borderWidth: 2, borderRadius: 8, borderColor: '#000', width: 54, paddingVertical: 5, textAlign: 'center', color: '#000' },
  addStageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 2,
    borderRadius: 8,
    borderColor: '#024BAB',
    borderStyle: 'dashed',
    paddingVertical: 10,
    justifyContent: 'center',
  },
  addStageBtnText: { fontSize: 12, fontWeight: '500', color: '#024BAB' },
});
