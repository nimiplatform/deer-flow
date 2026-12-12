export type SettingsIntent = {
  page: 'link' | 'account' | 'models';
  language: 'zh-CN' | 'en-US';
  scheme: 'dark' | 'light';
};

/** The workspace can only navigate to these settings, never invoke a Shell command. */
export function parseSettingsIntent(destination: URL): SettingsIntent | null {
  const page = destination.pathname.slice('/_nimi/'.length);
  const language = destination.searchParams.get('lang');
  const scheme = destination.searchParams.get('scheme');
  if ((page !== 'link' && page !== 'account' && page !== 'models')
    || (language !== 'en-US' && language !== 'zh-CN')
    || (scheme !== 'dark' && scheme !== 'light')
    || destination.searchParams.size !== 2 || destination.hash || destination.username || destination.password) return null;
  return { page, language, scheme };
}
