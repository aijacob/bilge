import { formatTitle } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

export default async function Home() {
  const m = await messages('en');
  return <main><h1>{formatTitle(m.welcome)}</h1></main>;
}
