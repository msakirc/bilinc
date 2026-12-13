import React from 'react';
import { Linking } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { PhotoAttribution } from '../PhotoAttribution';

describe('PhotoAttribution', () => {
  it('renders nothing when there is no attribution (user/owner photo)', () => {
    const { toJSON } = render(<PhotoAttribution attribution={null} />);
    expect(toJSON()).toBeNull();
  });

  it('shows the author and opens the license deed + source page on press', () => {
    const spy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    render(<PhotoAttribution attribution="Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/1)" />);

    expect(screen.getByText(/Ali Veli/)).toBeTruthy();

    fireEvent.press(screen.getByText('CC BY-SA 4.0'));
    expect(spy).toHaveBeenCalledWith('https://creativecommons.org/licenses/by-sa/4.0/');

    fireEvent.press(screen.getByText('Panoramax'));
    expect(spy).toHaveBeenCalledWith('https://p.x/1');
    spy.mockRestore();
  });

  it('renders the raw credit text when unparseable', () => {
    render(<PhotoAttribution attribution="© Some Source, all rights reserved" />);
    expect(screen.getByText('© Some Source, all rights reserved')).toBeTruthy();
  });
});
