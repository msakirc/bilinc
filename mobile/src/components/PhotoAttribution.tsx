import React from 'react';
import { View, Text, Linking, StyleSheet } from 'react-native';
import { parseAttribution } from '../lib/attribution';

interface Props {
  /** The `listing_photos.attribution` string; null/absent for user/owner photos. */
  attribution?: string | null;
}

// Small credit label over a storefront photo. CC-BY-SA (Panoramax/Commons) is a
// MANDATORY-attribution license, so this must stay visible — NOT optional chrome.
// Renders author + a tappable license deed + a tappable source page when the
// credit parses; otherwise the raw string as plain text (still a valid, visible
// credit). Renders nothing when there is no attribution. Mirror of web's
// PhotoAttribution.
export function PhotoAttribution({ attribution }: Props) {
  const p = parseAttribution(attribution);
  if (!p) return null;

  const open = (url: string) => {
    Linking.openURL(url).catch(() => {});
  };

  const structured = p.license || (p.source && p.source.label);

  return (
    <View style={styles.wrap}>
      {structured ? (
        <Text style={styles.text}>
          {p.author ? <Text style={styles.text}>{p.author}</Text> : null}
          {p.license ? (
            <Text style={styles.text}>
              {p.author ? ' · ' : ''}
              {p.license.url ? (
                <Text style={styles.link} onPress={() => open(p.license!.url!)}>
                  {p.license.label}
                </Text>
              ) : (
                p.license.label
              )}
            </Text>
          ) : null}
          {p.source && p.source.label ? (
            <Text style={styles.text}>
              {' · '}
              {p.source.url ? (
                <Text style={styles.link} onPress={() => open(p.source!.url!)}>
                  {p.source.label}
                </Text>
              ) : (
                p.source.label
              )}
            </Text>
          ) : null}
        </Text>
      ) : (
        <Text style={styles.text}>{p.raw}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    maxWidth: '90%',
  },
  text: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 11,
    lineHeight: 15,
  },
  link: {
    color: '#fff',
    textDecorationLine: 'underline',
  },
});
