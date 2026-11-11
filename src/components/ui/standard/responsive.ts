import { useEffect, useState } from 'react';

export function useNarrowScreen() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined'
    && window.matchMedia('(max-width: 767px)').matches);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return narrow;
}
