// Words on the profile page that must stay distinct and in one place.

import { describe, expect, it } from 'vitest';
import { translations } from '../../i18n/translations';
import profileSource from './Profile.jsx?raw';

describe('profile page words', () => {
  it.each(['nl', 'en', 'pap'])('gives the three save buttons their own names (%s)', (language) => {
    const { saveDetails, savePassword, saveNotifications } = translations[language].profile;
    expect(new Set([saveDetails, savePassword, saveNotifications]).size).toBe(3);
  });

  it('takes the role badge from the same role names as the header', () => {
    expect(profileSource).toContain('dashboard.roles.');
    expect(profileSource).not.toContain('>Staff<');
  });
});
