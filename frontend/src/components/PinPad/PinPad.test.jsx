// The PIN pad: big buttons, a real input, digits only, usable from a keyboard.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import PinPad from './PinPad';

function Harness({ onSubmit = () => {}, error = '' }) {
  const [value, setValue] = useState('');
  return (
    <PinPad
      value={value}
      onChange={setValue}
      onSubmit={() => onSubmit(value)}
      submitLabel="Sign in"
      error={error}
    />
  );
}

describe('PinPad', () => {
  it('has a labelled numeric input that is never offered for saving', () => {
    renderWithProviders(<Harness />);

    const input = screen.getByLabelText('PIN');
    expect(input).toHaveAttribute('inputmode', 'numeric');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(input).toHaveAttribute('type', 'password');
  });

  it('takes digits from the on-screen pad and deletes the last one', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    for (const digit of ['4', '8', '2', '6']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    expect(screen.getByLabelText('PIN')).toHaveValue('4826');

    await user.click(screen.getByRole('button', { name: 'Delete last digit' }));
    expect(screen.getByLabelText('PIN')).toHaveValue('482');
  });

  it('keeps only digits, at most six', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.type(screen.getByLabelText('PIN'), '4a8b2c6d3e9f7g');

    expect(screen.getByLabelText('PIN')).toHaveValue('482639');
  });

  it('will not send fewer than four digits', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(<Harness onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText('PIN'), '482{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();

    await user.type(screen.getByLabelText('PIN'), '6{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('4826');
  });

  it('is fully usable from the keyboard: Tab reaches the pad, Enter presses a key', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.tab(); // the input
    await user.tab(); // the "1" key
    expect(screen.getByRole('button', { name: '1' })).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(screen.getByLabelText('PIN')).toHaveValue('1');
  });

  it('announces an error', () => {
    renderWithProviders(<Harness error="Wrong PIN. 3 tries left." />);

    expect(screen.getByRole('alert')).toHaveTextContent('Wrong PIN. 3 tries left.');
    expect(screen.getByLabelText('PIN')).toHaveAttribute('aria-invalid', 'true');
  });
});
