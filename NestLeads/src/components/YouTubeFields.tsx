import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Icon from './Icon';

export interface YouTubeOptions {
  youtubeTitle: string;
  youtubePrivacy: 'public' | 'unlisted' | 'private';
  youtubeMadeForKids: boolean;
}

export const youtubeOptions = (from?: any): YouTubeOptions => ({
  youtubeTitle: from?.youtubeTitle || '',
  youtubePrivacy: from?.youtubePrivacy || 'public',
  youtubeMadeForKids: !!from?.youtubeMadeForKids,
});

const PRIVACY: [YouTubeOptions['youtubePrivacy'], string][] = [
  ['public', 'Public'],
  ['unlisted', 'Unlisted'],
  ['private', 'Private'],
];

/** Settings only YouTube needs; the caption and hashtags become the description and tags. */
export default function YouTubeFields({
  value,
  onChange,
}: {
  value: YouTubeOptions;
  onChange: (v: YouTubeOptions) => void;
}) {
  return (
    <View style={s.box}>
      <Text style={s.label}>YouTube video title</Text>
      <TextInput
        style={s.input}
        maxLength={100}
        value={value.youtubeTitle}
        onChangeText={youtubeTitle => onChange({ ...value, youtubeTitle })}
        placeholder="Leave empty to use the caption's first line"
        placeholderTextColor="#94a3b8"
      />
      <Text style={s.label}>Who can watch</Text>
      <View style={s.row}>
        {PRIVACY.map(([id, label]) => {
          const on = value.youtubePrivacy === id;
          return (
            <TouchableOpacity
              key={id}
              style={[s.option, on && s.optionOn]}
              onPress={() => onChange({ ...value, youtubePrivacy: id })}
              accessibilityState={{ selected: on }}
            >
              <Text style={[s.optionText, on && { color: '#fff' }]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <TouchableOpacity
        style={[s.row, { alignItems: 'center' }]}
        onPress={() => onChange({ ...value, youtubeMadeForKids: !value.youtubeMadeForKids })}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: value.youtubeMadeForKids }}
      >
        <View style={[s.check, value.youtubeMadeForKids && s.optionOn]}>
          {value.youtubeMadeForKids && <Icon name="checkmark" size={14} color="#fff" />}
        </View>
        <Text style={s.kids}>This video is made for kids</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 2, borderColor: '#000', padding: 12, gap: 10, marginTop: 12, backgroundColor: '#fff' },
  label: { fontSize: 13, fontWeight: '500', color: '#000' },
  input: { borderWidth: 2, borderColor: '#000', paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#000' },
  row: { flexDirection: 'row', gap: 8 },
  option: { flex: 1, borderWidth: 2, borderColor: '#000', paddingVertical: 10, alignItems: 'center' },
  optionOn: { backgroundColor: '#024BAB' },
  optionText: { fontSize: 13, fontWeight: '500', color: '#000' },
  check: { width: 22, height: 22, borderWidth: 2, borderColor: '#000', alignItems: 'center', justifyContent: 'center' },
  kids: { flex: 1, fontSize: 13, color: '#000' },
});
