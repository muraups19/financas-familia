import { useEffect, useState } from 'react';

export type Route = { page: string; id?: string; query: URLSearchParams };

function parse(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, q = ''] = h.split('?');
  const [page = 'painel', id] = path.split('/');
  return { page: page || 'painel', id, query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(path: string): void {
  window.location.hash = '#/' + path.replace(/^\//, '');
}
