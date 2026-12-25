import React, { useState } from 'react';
import { ActivityIndicator, Alert, Linking, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { leadsAPI, uploadFile } from '../services/api';
import { getStatusLabel } from '../constants/statusConstants';
import Icon from './Icon';

/** Score, duplicates + merge, files and the WhatsApp opt-out of one lead (same as web). */
export default function LeadExtras({ lead, canMerge, onRefresh }: { lead: any; canMerge?: boolean; onRefresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      await fn();
      onRefresh();
    } catch (e: any) {
      Alert.alert("Couldn't do that", e.message);
    } finally {
      setBusy(false);
    }
  };

  const picked = (res: any) => {
    const a = res?.assets?.[0];
    if (res?.errorMessage) return Alert.alert("Couldn't open that", res.errorMessage);
    if (!a?.uri) return;
    const name = a.fileName || `photo-${Date.now()}.jpg`;
    run(async () => {
      const url = await uploadFile(a.uri, name, a.type || 'image/jpeg');
      await leadsAPI.addFile(lead._id, { url, name });
    });
  };
  const add = () =>
    Alert.alert('Add photo or video', undefined, [
      { text: 'Camera', onPress: () => launchCamera({ mediaType: 'photo', quality: 0.8 }, picked) },
      { text: 'Gallery', onPress: () => launchImageLibrary({ mediaType: 'mixed', selectionLimit: 1 }, picked) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  const merge = (d: any) =>
    Alert.alert('Merge leads?', `Notes, history, files and calls of "${d.name}" move into "${lead.name}", and "${d.name}" goes to Trash.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Merge', onPress: () => run(() => leadsAPI.merge(lead._id, d._id)) },
    ]);

  const stopped: string = lead.whatsappOptOut || '';
  return (
    <View style={s.box}>
      {typeof lead.score === 'number' ? (
        <Text style={s.text}>
          <Text style={s.bold}>Score {lead.score}/100</Text>
          {lead.scoreReasons?.length ? ` · ${lead.scoreReasons.join(', ')}` : ''}
        </Text>
      ) : null}

      {lead.duplicates?.length ? (
        <View style={s.dup}>
          <Text style={s.bold}>Same phone number on {lead.duplicates.length} other lead(s)</Text>
          {lead.duplicates.map((d: any) => (
            <View key={d._id} style={s.row}>
              <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>
                {d.name} · {getStatusLabel(d.status)} · {d.assignedTo?.name || 'Unassigned'}
              </Text>
              {canMerge ? (
                <TouchableOpacity style={s.btn} disabled={busy} onPress={() => merge(d)}>
                  <Text style={s.btnText}>Merge into this</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      <View style={s.row}>
        <Text style={[s.bold, { flex: 1 }]}>Files</Text>
        {busy ? <ActivityIndicator size="small" color="#024BAB" /> : null}
        <TouchableOpacity style={s.btn} disabled={busy} onPress={add}>
          <Text style={s.btnText}>+ Add</Text>
        </TouchableOpacity>
      </View>
      {(lead.files || []).map((f: any) => (
        <View key={f._id} style={s.row}>
          <Icon name="document-text-outline" size={14} color="#000" />
          <Text style={[s.text, s.link]} numberOfLines={1} onPress={() => Linking.openURL(f.url)}>
            {f.name}
          </Text>
          <TouchableOpacity
            hitSlop={8}
            disabled={busy}
            accessibilityLabel="Remove file"
            onPress={() =>
              Alert.alert('Remove file?', f.name, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Remove', style: 'destructive', onPress: () => run(() => leadsAPI.removeFile(lead._id, f._id)) },
              ])
            }
          >
            <Icon name="trash-outline" size={15} color="#dc2626" />
          </TouchableOpacity>
        </View>
      ))}

      {lead.phone && lead.whatsappOptOut !== undefined ? (
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.text}>Don't send automatic or bulk WhatsApp</Text>
            {stopped === 'customer' ? <Text style={s.warn}>They replied STOP. They can reply START to resume.</Text> : null}
          </View>
          <Switch
            value={!!stopped}
            disabled={busy || stopped === 'customer'}
            onValueChange={v => run(() => leadsAPI.setOptOut(lead._id, v))}
          />
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { gap: 8, marginTop: 10 },
  dup: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff7ed', padding: 8, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { fontSize: 12, color: '#000' },
  bold: { fontSize: 12, fontWeight: '700', color: '#000' },
  link: { flex: 1, textDecorationLine: 'underline' },
  warn: { fontSize: 11, color: '#dc2626' },
  btn: { borderWidth: 2, borderColor: '#000', backgroundColor: '#fff', paddingHorizontal: 8, paddingVertical: 4 },
  btnText: { fontSize: 11, fontWeight: '600', color: '#000' },
});
