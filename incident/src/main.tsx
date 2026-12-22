import { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { loadFlags } from './net/flags';
import { Join } from './pages/Join';
import { Operator } from './pages/Operator';
import { Review } from './pages/Review';
import { Room } from './pages/Room';
import { applyTheme } from './theme';
import './styles.css';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

function App() {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump((n) => n + 1);
    addEventListener('popstate', on);
    addEventListener('hashchange', on);
    return () => {
      removeEventListener('popstate', on);
      removeEventListener('hashchange', on);
    };
  }, []);
  const [, page, id] = location.pathname.split('/');
  if (page === 'join') return <Join key={location.hash} invite={location.hash.slice(1)} />;
  if (page === 'live' && id) return <Room key={id} id={id} />;
  if (page === 'review' && id) return <Review key={id} id={id} />;
  return <Operator />;
}

void loadFlags().then(() => ReactDOM.createRoot(document.getElementById('root')!).render(<App />));
