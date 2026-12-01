// SPDX-License-Identifier: GPL-3.0-or-later
// Phone width: under 768 px the editor, Inicio and Settings take their phone layout.
import { useEffect, useState } from 'preact/hooks';

export const PHONE = '(max-width: 767px)';

export function usePhone(): boolean {
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const m = matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}
