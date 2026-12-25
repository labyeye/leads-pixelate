import { createNavigationContainerRef } from '@react-navigation/native';

export const navigationRef = createNavigationContainerRef<any>();

/** Open a lead from anywhere. Remembers the tab it was opened from, so back returns there. */
export function navigateToLead(leadId: string) {
  if (!navigationRef.isReady()) return;
  const root = navigationRef.getRootState();
  const tab = root?.routes[root.index]?.name;
  if (tab === 'LeadsStack') {
    // Keep the original tab when one lead replaces another (e.g. from a push notification).
    const current = navigationRef.getCurrentRoute();
    const from = current?.name === 'LeadDetail' ? (current.params as any)?.from : undefined;
    navigationRef.navigate('LeadsStack', {
      screen: 'LeadDetail',
      params: { leadId, from },
    });
    return;
  }
  navigationRef.navigate('LeadsStack', {
    screen: 'LeadDetail',
    params: { leadId, from: tab },
  });
}

/** Where a tapped notification (inbox row or push) should land. `screen` names the destination. */
export function navigateFromNotification(data?: {
  screen?: string;
  id?: string;
  leadId?: string;
}) {
  if (!navigationRef.isReady()) return;
  const screen = data?.screen;
  const leadId = data?.leadId || (screen === 'LeadDetail' ? data?.id : undefined);
  if (leadId) return navigateToLead(leadId);
  if (screen === 'Leads')
    return navigationRef.navigate('LeadsStack', { screen: 'LeadsList' });
  if (screen === 'SocialPlanner')
    return navigationRef.navigate('SocialStack', { screen: 'SocialPlanner' });
  if (screen === 'SocialPlan')
    return navigationRef.navigate('SocialStack', { screen: 'SocialPlanSheet' });
  if (screen === 'Meetings' || screen === 'Quotations' || screen === 'WhatsAppInbox')
    return navigationRef.navigate('More', { screen });
  navigationRef.navigate('More', { screen: 'Notifications' });
}
