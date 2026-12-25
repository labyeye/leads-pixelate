import React, { useEffect, useState } from 'react';
import { Alert, AppState, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getOfflineState, onOfflineChange } from '../services/offline';
import { sendWaiting } from '../services/api';

/** Thin strip while there is no internet or changes are waiting; also what sends them. */
export default function OfflineBar() {
  const insets = useSafeAreaInsets();
  const [s, setS] = useState(getOfflineState());

  useEffect(() => {
    const send = async () => {
      const r = await sendWaiting();
      if (r.refused.length) Alert.alert('Some offline changes were not saved', r.refused.join('\n\n'));
    };
    send();
    const off = onOfflineChange(next => {
      setS(prev => {
        if (prev.offline && !next.offline) send(); // back online
        return next;
      });
    });
    const timer = setInterval(() => getOfflineState().waiting > 0 && send(), 60000);
    const app = AppState.addEventListener('change', st => st === 'active' && send());
    return () => {
      off();
      clearInterval(timer);
      app.remove();
    };
  }, []);

  if (!s.offline && !s.waiting) return null;
  return (
    <View style={{ backgroundColor: '#FFDE00', paddingTop: insets.top + 4, paddingBottom: 6, paddingHorizontal: 12 }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: '#000', textAlign: 'center' }}>
        {s.offline ? 'No internet: showing saved leads.' : 'Sending your offline changes…'}
        {s.waiting ? ` ${s.waiting} change${s.waiting > 1 ? 's' : ''} waiting to be sent.` : ''}
      </Text>
    </View>
  );
}
