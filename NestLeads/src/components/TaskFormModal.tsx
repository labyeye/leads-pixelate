import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibrary } from 'react-native-image-picker';
import Icon from './Icon';
import FieldLabel from './FieldLabel';
import DateTimeField from './DateTimeField';
import { tasksAPI, uploadFile } from '../services/api';
import { STATUSES, PRIORITIES } from '../lib/taskMeta';

const PRIMARY = '#024BAB';

type Att = { _id?: string; kind: string; name: string; url: string; note?: string; size?: number };

const kindOf = (mime = '') =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';

function Chips({ options, value, onChange }: { options: { key: string; label: string; color: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={s.chipRow}>
      {options.map(o => {
        const on = value === o.key;
        return (
          <TouchableOpacity key={o.key} onPress={() => onChange(o.key)} style={[s.chip, on && { backgroundColor: o.color }]}>
            <Text style={[s.chipText, on && { color: '#fff' }]}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/** Create / edit a task: details, checklist, tags and references (photos, videos, links, notes). */
export default function TaskFormModal({
  visible,
  task,
  defaultDue,
  users,
  onClose,
  onSaved,
  onDeleted,
}: {
  visible: boolean;
  task: any | null;
  defaultDue?: Date | null;
  users: { _id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('todo');
  const [priority, setPriority] = useState('medium');
  const [due, setDue] = useState<Date | null>(null);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tag, setTag] = useState('');
  const [checklist, setChecklist] = useState<{ text: string; done: boolean }[]>([]);
  const [item, setItem] = useState('');
  const [atts, setAtts] = useState<Att[]>([]);
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setTitle(task?.title || '');
    setDescription(task?.description || '');
    setStatus(task?.status || 'todo');
    setPriority(task?.priority || 'medium');
    setDue(task?.dueDate ? new Date(task.dueDate) : defaultDue || null);
    setAssignees((task?.assignees || []).map((a: any) => a._id));
    setTags(task?.tags || []);
    setChecklist(task?.checklist || []);
    setAtts(task?.attachments || []);
    setTag('');
    setItem('');
    setLink('');
    setNote('');
  }, [visible, task, defaultDue]);

  const pickMedia = () =>
    launchImageLibrary({ mediaType: 'mixed', selectionLimit: 5, quality: 0.9 }, async res => {
      if (res.didCancel || !res.assets?.length) return;
      setUploading(true);
      try {
        const done: Att[] = [];
        for (const a of res.assets) {
          if (!a.uri) continue;
          const name = a.fileName || `file-${Date.now()}`;
          const url = await uploadFile(a.uri, name, a.type || 'application/octet-stream');
          done.push({ kind: kindOf(a.type), name, url, size: a.fileSize });
        }
        setAtts(x => [...x, ...done]);
      } catch (e: any) {
        Alert.alert('Upload failed', e.message);
      } finally {
        setUploading(false);
      }
    });

  const addLink = () => {
    let u = link.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
      const host = u.replace(/^https?:\/\//i, '').split('/')[0];
      if (!host.includes('.')) throw new Error('bad');
      setAtts(x => [...x, { kind: 'link', name: host, url: u }]);
      setLink('');
    } catch {
      Alert.alert('Invalid link', 'Enter a full web address.');
    }
  };

  const addTag = () => {
    const t = tag.trim().slice(0, 30);
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setTag('');
  };

  const save = async () => {
    if (!title.trim()) return Alert.alert('Title is required');
    try {
      setBusy(true);
      const payload: any = {
        title: title.trim(),
        description,
        status,
        priority,
        dueDate: due ? due.toISOString() : null,
        assignees,
        tags,
        checklist,
        attachments: atts,
      };
      // Alerts are set up on the web; send them back untouched so editing here never wipes them.
      if (task) payload.alerts = task.alerts || [];
      if (task) await tasksAPI.update(task._id, payload);
      else await tasksAPI.create(payload);
      onSaved();
    } catch (e: any) {
      Alert.alert('Save failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Delete task?', task?.title, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await tasksAPI.delete(task._id);
            onDeleted?.();
          } catch (e: any) {
            Alert.alert('Delete failed', e.message);
          }
        },
      },
    ]);

  const done = checklist.filter(c => c.done).length;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[s.wrap, { paddingTop: insets.top }]}>
        <View style={s.head}>
          <TouchableOpacity onPress={onClose} hitSlop={10}>
            <Icon name="close-circle-outline" size={24} color="#fff" />
          </TouchableOpacity>
          <Text style={s.headTitle}>{task ? 'Edit Task' : 'New Task'}</Text>
          <TouchableOpacity onPress={save} disabled={busy} style={s.saveBtn}>
            {busy ? <ActivityIndicator size="small" color="#000" /> : <Text style={s.saveText}>Save</Text>}
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40, gap: 14 }} keyboardShouldPersistTaps="handled">
          <View>
            <FieldLabel>Title *</FieldLabel>
            <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="What needs to be done?" maxLength={200} />
          </View>
          <View>
            <FieldLabel>Description</FieldLabel>
            <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} value={description} onChangeText={setDescription} multiline placeholder="Details, instructions..." />
          </View>
          <View>
            <FieldLabel>Status</FieldLabel>
            <Chips options={STATUSES} value={status} onChange={setStatus} />
          </View>
          <View>
            <FieldLabel>Priority</FieldLabel>
            <Chips options={PRIORITIES} value={priority} onChange={setPriority} />
          </View>
          <View>
            <FieldLabel>Due date</FieldLabel>
            <DateTimeField value={due || new Date()} onChange={setDue} />
            {due ? (
              <TouchableOpacity onPress={() => setDue(null)}>
                <Text style={s.clear}>Clear due date</Text>
              </TouchableOpacity>
            ) : (
              <Text style={s.hintText}>No due date set. Tap above to choose one.</Text>
            )}
          </View>

          <View>
            <FieldLabel>Assign to</FieldLabel>
            <View style={s.chipRow}>
              {users.map(u => {
                const on = assignees.includes(u._id);
                return (
                  <TouchableOpacity key={u._id} onPress={() => setAssignees(on ? assignees.filter(x => x !== u._id) : [...assignees, u._id])} style={[s.chip, on && { backgroundColor: PRIMARY }]}>
                    <Text style={[s.chipText, on && { color: '#fff' }]}>{u.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View>
            <FieldLabel>Tags</FieldLabel>
            <View style={s.chipRow}>
              {tags.map(t => (
                <TouchableOpacity key={t} style={[s.chip, { backgroundColor: '#FFDE00' }]} onPress={() => setTags(tags.filter(x => x !== t))}>
                  <Text style={s.chipText}>{t}  ×</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput style={s.input} value={tag} onChangeText={setTag} onSubmitEditing={addTag} onBlur={addTag} placeholder="Type a tag and press done" returnKeyType="done" />
          </View>

          <View>
            <View style={s.rowBetween}>
              <FieldLabel>Checklist</FieldLabel>
              {checklist.length > 0 ? <Text style={s.hintText}>{done}/{checklist.length}</Text> : null}
            </View>
            {checklist.length > 0 ? (
              <View style={s.progress}>
                <View style={[s.progressFill, { width: `${(done / checklist.length) * 100}%` }]} />
              </View>
            ) : null}
            {checklist.map((c, i) => (
              <View key={i} style={s.checkRow}>
                <TouchableOpacity onPress={() => setChecklist(checklist.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}>
                  <Icon name={c.done ? 'checkmark-circle' : 'checkmark-circle-outline'} size={22} color={c.done ? '#16a34a' : '#00000066'} />
                </TouchableOpacity>
                <Text style={[s.checkText, c.done && { textDecorationLine: 'line-through', color: '#00000066' }]}>{c.text}</Text>
                <TouchableOpacity onPress={() => setChecklist(checklist.filter((_, j) => j !== i))} hitSlop={8}>
                  <Icon name="trash-outline" size={16} color="#dc2626" />
                </TouchableOpacity>
              </View>
            ))}
            <View style={s.addRow}>
              <TextInput style={[s.input, { flex: 1 }]} value={item} onChangeText={setItem} placeholder="Add a step" onSubmitEditing={() => { if (item.trim()) { setChecklist([...checklist, { text: item.trim(), done: false }]); setItem(''); } }} returnKeyType="done" />
              <TouchableOpacity style={s.addBtn} onPress={() => { if (item.trim()) { setChecklist([...checklist, { text: item.trim(), done: false }]); setItem(''); } }}>
                <Icon name="add-circle-outline" size={20} color="#000" />
              </TouchableOpacity>
            </View>
          </View>

          <View>
            <FieldLabel>References</FieldLabel>
            <TouchableOpacity style={s.upload} onPress={pickMedia} disabled={uploading}>
              {uploading ? <ActivityIndicator color={PRIMARY} /> : <Icon name="cloud-upload-outline" size={22} color={PRIMARY} />}
              <Text style={s.uploadText}>{uploading ? 'Uploading...' : 'Add photos or videos'}</Text>
            </TouchableOpacity>
            <View style={s.addRow}>
              <TextInput style={[s.input, { flex: 1 }]} value={link} onChangeText={setLink} placeholder="Paste a link" autoCapitalize="none" keyboardType="url" onSubmitEditing={addLink} />
              <TouchableOpacity style={s.addBtn} onPress={addLink}>
                <Icon name="link-outline" size={20} color="#000" />
              </TouchableOpacity>
            </View>
            <View style={s.addRow}>
              <TextInput style={[s.input, { flex: 1 }]} value={note} onChangeText={setNote} placeholder="Add a quick note" />
              <TouchableOpacity style={s.addBtn} onPress={() => { if (note.trim()) { setAtts([...atts, { kind: 'note', name: note.trim().slice(0, 40), url: '', note: note.trim() }]); setNote(''); } }}>
                <Icon name="create-outline" size={20} color="#000" />
              </TouchableOpacity>
            </View>
            {atts.map((a, i) => (
              <View key={(a._id || a.url) + i} style={s.attRow}>
                <Icon name={a.kind === 'link' ? 'link-outline' : a.kind === 'video' ? 'videocam-outline' : a.kind === 'image' ? 'image-outline' : a.kind === 'note' ? 'create-outline' : 'document-outline'} size={18} color={PRIMARY} />
                <Text style={s.attText} numberOfLines={1}>{a.name || a.url}</Text>
                <TouchableOpacity onPress={() => setAtts(atts.filter((_, j) => j !== i))} hitSlop={8}>
                  <Icon name="close-circle-outline" size={18} color="#dc2626" />
                </TouchableOpacity>
              </View>
            ))}
          </View>

          {task ? (
            <View style={s.alertNote}>
              <Icon name="flash-outline" size={16} color="#f59e0b" />
              <Text style={s.alertNoteText}>
                {(task.alerts || []).length
                  ? `${task.alerts.length} email/WhatsApp alert(s) set on this task. They stay as they are; edit them on the web.`
                  : 'Email and WhatsApp alerts can be added from the web app.'}
              </Text>
            </View>
          ) : null}

          {task && onDeleted ? (
            <TouchableOpacity style={s.delete} onPress={remove}>
              <Icon name="trash-outline" size={18} color="#dc2626" />
              <Text style={s.deleteText}>Delete task</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#fff' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: PRIMARY, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 2, borderBottomColor: '#000' },
  headTitle: { color: '#fff', fontSize: 16, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 1 },
  saveBtn: { backgroundColor: '#FFDE00', borderWidth: 2, borderColor: '#000', paddingHorizontal: 14, paddingVertical: 6, minWidth: 64, alignItems: 'center' },
  saveText: { fontWeight: '600', color: '#000' },
  input: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#000', backgroundColor: '#fff' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  chip: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#fff' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#000' },
  clear: { marginTop: 6, fontSize: 12, fontWeight: '600', color: '#dc2626' },
  hintText: { marginTop: 4, fontSize: 11, color: '#00000066' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progress: { height: 10, borderWidth: 2, borderColor: '#000', marginBottom: 8 },
  progressFill: { height: '100%', backgroundColor: '#16a34a' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  checkText: { flex: 1, fontSize: 14, color: '#000' },
  addRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  addBtn: { width: 44, borderWidth: 2, borderColor: '#000', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFDE00' },
  upload: { borderWidth: 2, borderColor: '#000', borderStyle: 'dashed', padding: 16, alignItems: 'center', gap: 4 },
  uploadText: { fontSize: 13, fontWeight: '600', color: '#000' },
  attRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 2, borderColor: '#00000033', padding: 8, marginTop: 8 },
  attText: { flex: 1, fontSize: 13, color: '#000' },
  alertNote: { flexDirection: 'row', gap: 8, borderWidth: 2, borderColor: '#000', borderStyle: 'dashed', padding: 10, backgroundColor: '#FFDE0022' },
  alertNoteText: { flex: 1, fontSize: 12, color: '#000' },
  delete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 2, borderColor: '#dc2626', padding: 12 },
  deleteText: { color: '#dc2626', fontWeight: '600' },
});
