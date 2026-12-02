import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  ScrollView,
  StatusBar,
  Text,
  View,
  Pressable,
  StyleSheet,
} from 'react-native';

import * as Battery from 'expo-battery';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
);

const BACKGROUND_TASK_NAME = 'SAVE_BATTERY_INFO';

/* ───────────── Design tokens ───────────── */
const C = {
  bgTop: '#0B1026',
  bgMid: '#1A1040',
  bgBottom: '#05060D',
  glass: 'rgba(255,255,255,0.06)',
  glassStrong: 'rgba(255,255,255,0.10)',
  stroke: 'rgba(255,255,255,0.12)',
  white: '#FFFFFF',
  text: '#F2F4FA',
  muted: 'rgba(235,238,255,0.58)',
  faint: 'rgba(235,238,255,0.35)',
  accentA: '#FF5C7A',
  accentB: '#7B5CFF',
  green: '#34E3A6',
  amber: '#FFC25C',
};

const ACCENT_GRADIENT = [C.accentA, C.accentB] as const;

BackgroundTask; // keep import referenced for tree-shaking safety

/* ───────────── Background task ───────────── */
TaskManager.defineTask(BACKGROUND_TASK_NAME, async () => {
  try {
    const widgetId = await AsyncStorage.getItem('widget-id');

    if (!widgetId) {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }

    const level = await Battery.getBatteryLevelAsync();

    if (level < 0) {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }

    const { error } = await supabase
      .from('info')
      .upsert(
        {
          'widget-id': widgetId,
          battery: Math.round(level * 100),
        },
        { onConflict: 'widget-id' }
      );

    if (error) throw error;

    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    console.error('Background sync failed:', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

async function registerBackgroundTask() {
  const registered = await TaskManager.isTaskRegisteredAsync(
    BACKGROUND_TASK_NAME
  );

  if (!registered) {
    await BackgroundTask.registerTaskAsync(BACKGROUND_TASK_NAME, {
      minimumInterval: 15,
    });
  }
}

/* ───────────── UI building blocks ───────────── */

function AppBackground({ children }: any) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bgBottom }}>
      <StatusBar barStyle="light-content" />
      <LinearGradient
        colors={[C.bgTop, C.bgMid, C.bgBottom]}
        locations={[0, 0.45, 1]}
        style={StyleSheet.absoluteFill}
      />
      {/* ambient glows */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -90,
          right: -80,
          width: 280,
          height: 280,
          borderRadius: 140,
          backgroundColor: C.accentB,
          opacity: 0.28,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 220,
          left: -120,
          width: 260,
          height: 260,
          borderRadius: 130,
          backgroundColor: C.accentA,
          opacity: 0.14,
        }}
      />
      {/* blur turns the circles into soft light */}
      <BlurView
        pointerEvents="none"
        intensity={90}
        tint="dark"
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}

function Glass({ children, style = {}, strong = false }: any) {
  return (
    <View
      style={[
        {
          borderRadius: 30,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: C.stroke,
          backgroundColor: strong ? C.glassStrong : C.glass,
        },
        style,
      ]}
    >
      <BlurView intensity={25} tint="dark" style={{ padding: 20 }}>
        {children}
      </BlurView>
    </View>
  );
}

function SectionTitle({ title, subtitle }: any) {
  return (
    <View style={{ marginTop: 30, marginBottom: 14, paddingHorizontal: 6 }}>
      <Text
        style={{
          color: C.text,
          fontSize: 20,
          fontWeight: '700',
          letterSpacing: -0.3,
        }}
      >
        {title}
      </Text>
      {!!subtitle && (
        <Text style={{ color: C.muted, fontSize: 13, marginTop: 3 }}>
          {subtitle}
        </Text>
      )}
    </View>
  );
}

function IconBubble({ name, color = C.text, size = 22 }: any) {
  return (
    <View
      style={{
        width: 48,
        height: 48,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderWidth: 1,
        borderColor: C.stroke,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={name} size={size} color={color} />
    </View>
  );
}

function ActionButton({
  title,
  onPress,
  icon,
  secondary = false,
  danger = false,
}: any) {
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 14,
      }}
    >
      {!!icon && (
        <Ionicons
          name={icon}
          size={18}
          color={danger ? '#FF7A8F' : C.white}
        />
      )}
      <Text
        style={{
          color: danger ? '#FF7A8F' : C.white,
          fontWeight: '700',
          fontSize: 14,
        }}
      >
        {title}
      </Text>
    </View>
  );

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        borderRadius: 20,
        overflow: 'hidden',
        transform: [{ scale: pressed ? 0.97 : 1 }],
        opacity: pressed ? 0.9 : 1,
        borderWidth: secondary ? 1 : 0,
        borderColor: danger ? 'rgba(255,92,122,0.35)' : C.stroke,
        backgroundColor: secondary ? 'rgba(255,255,255,0.07)' : 'transparent',
      })}
    >
      {secondary ? (
        content
      ) : (
        <LinearGradient
          colors={ACCENT_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          {content}
        </LinearGradient>
      )}
    </Pressable>
  );
}

function StatusPill({ label }: { label: string }) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1800,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: 22,
        backgroundColor: 'rgba(52,227,166,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(52,227,166,0.28)',
      }}
    >
      <View style={{ width: 10, height: 10 }}>
        <Animated.View
          style={{
            position: 'absolute',
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: C.green,
            opacity: pulse.interpolate({
              inputRange: [0, 1],
              outputRange: [0.6, 0],
            }),
            transform: [
              {
                scale: pulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1, 2.6],
                }),
              },
            ],
          }}
        />
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: C.green,
          }}
        />
      </View>
      <Text style={{ color: '#B6F5DD', fontSize: 12, fontWeight: '600' }}>
        {label}
      </Text>
    </View>
  );
}

function Corner({ pos }: { pos: 'tl' | 'tr' | 'bl' | 'br' }) {
  const size = 44;
  const t = 4;
  const base: any = {
    position: 'absolute',
    width: size,
    height: size,
    borderColor: C.white,
  };
  const map: any = {
    tl: { top: 0, left: 0, borderTopWidth: t, borderLeftWidth: t, borderTopLeftRadius: 28 },
    tr: { top: 0, right: 0, borderTopWidth: t, borderRightWidth: t, borderTopRightRadius: 28 },
    bl: { bottom: 0, left: 0, borderBottomWidth: t, borderLeftWidth: t, borderBottomLeftRadius: 28 },
    br: { bottom: 0, right: 0, borderBottomWidth: t, borderRightWidth: t, borderBottomRightRadius: 28 },
  };
  return <View style={[base, map[pos]]} />;
}

/* ───────────── Screen ───────────── */

export const Home = () => {
  const [isSetupComplete, setIsSetupComplete] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [permission, requestPermission] = useCameraPermissions();

  const scannedRef = useRef(false);

  const battery = Battery.usePowerState();

  const [clipboardText, setClipboardText] = useState('');
  const [clipboardTime, setClipboardTime] = useState('');
  const [readingClipboard, setReadingClipboard] = useState(false);

  const batteryPercentage =
    battery.batteryLevel != null && battery.batteryLevel >= 0
      ? Math.round(battery.batteryLevel * 100)
      : null;

  const isCharging =
    battery.batteryState === Battery.BatteryState.CHARGING;

  // Battery colour follows the level, like One UI
  const level = batteryPercentage ?? 0;
  const batteryColors: readonly [string, string] = isCharging
    ? ['#34E3A6', '#1FB6FF']
    : level <= 20
    ? ['#FF5C7A', '#FF8A5C']
    : level <= 50
    ? ['#FFC25C', '#FF9F5C']
    : ['#34E3A6', '#5CE1FF'];

  useEffect(() => {
    const checkSetup = async () => {
      try {
        const scanned = await AsyncStorage.getItem('scanned');
        setIsSetupComplete(scanned === 'true');
      } catch (error) {
        console.log(error);
      } finally {
        setIsChecking(false);
      }
    };

    checkSetup();
  }, []);

  useEffect(() => {
    registerBackgroundTask().catch(console.log);
  }, []);

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scannedRef.current) return;

    scannedRef.current = true;

    try {
      const { error } = await supabase.from('info').upsert(
        {
          'widget-id': data,
          battery: batteryPercentage ?? 0,
        },
        { onConflict: 'widget-id' }
      );

      if (error) throw error;

      await AsyncStorage.setItem('widget-id', data);
      await AsyncStorage.setItem('scanned', 'true');

      setIsSetupComplete(true);
    } catch (error) {
      scannedRef.current = false;
      console.log('Pairing error:', error);

      Alert.alert(
        'Pairing failed',
        'Could not connect to your desktop. Please try again.'
      );
    }
  };

  const readClipboard = async () => {
    try {
      setReadingClipboard(true);

      const text = await Clipboard.getStringAsync();

      setClipboardText(text);
      setClipboardTime('Read just now');
    } catch {
      Alert.alert('Error', 'Could not read your clipboard.');
    } finally {
      setReadingClipboard(false);
    }
  };

  const copyToPhone = async () => {
    if (!clipboardText.trim()) {
      Alert.alert('Empty clipboard', 'There is no text to copy.');
      return;
    }

    await Clipboard.setStringAsync(clipboardText);

    Alert.alert('Copied', 'Text copied to your phone clipboard.');
  };

  const disconnectDesktop = () => {
    Alert.alert(
      'Disconnect desktop?',
      'You will need to scan the QR code again to reconnect.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            await AsyncStorage.multiRemove(['widget-id', 'scanned']);

            scannedRef.current = false;
            setIsSetupComplete(false);
          },
        },
      ]
    );
  };

  /* ── Loading ── */
  if (isChecking) {
    return <AppBackground />;
  }

  /* ── Camera permission ── */
  if (!isSetupComplete && !permission?.granted) {
    return (
      <AppBackground>
        <View
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            padding: 28,
          }}
        >
          <Glass style={{ width: '100%' }} strong>
            <View style={{ alignItems: 'center', paddingVertical: 10 }}>
              <LinearGradient
                colors={ACCENT_GRADIENT}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  width: 84,
                  height: 84,
                  borderRadius: 30,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 24,
                }}
              >
                <Ionicons name="qr-code-outline" size={40} color="#fff" />
              </LinearGradient>

              <Text
                style={{
                  color: C.text,
                  fontSize: 26,
                  fontWeight: '800',
                  letterSpacing: -0.5,
                }}
              >
                Allow camera access
              </Text>

              <Text
                style={{
                  color: C.muted,
                  textAlign: 'center',
                  marginTop: 12,
                  marginBottom: 26,
                  lineHeight: 22,
                  fontSize: 14,
                }}
              >
                AXU uses your camera once, to scan the QR code shown on your
                Ubuntu desktop and pair the two devices.
              </Text>

              <View style={{ flexDirection: 'row' }}>
                <ActionButton
                  title="Allow camera"
                  icon="camera-outline"
                  onPress={requestPermission}
                />
              </View>
            </View>
          </Glass>
        </View>
      </AppBackground>
    );
  }

  /* ── QR scanner ── */
  if (!isSetupComplete) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <StatusBar barStyle="light-content" />
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handleBarcodeScanned}
        />

        <LinearGradient
          pointerEvents="none"
          colors={['rgba(5,6,13,0.92)', 'rgba(5,6,13,0.25)', 'rgba(5,6,13,0.92)']}
          locations={[0, 0.5, 1]}
          style={StyleSheet.absoluteFill}
        />

        <View
          pointerEvents="none"
          style={{
            ...StyleSheet.absoluteFillObject,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              color: C.white,
              fontSize: 34,
              fontWeight: '900',
              letterSpacing: 4,
            }}
          >
            AXU
          </Text>
          <Text style={{ color: C.muted, marginTop: 6, marginBottom: 44 }}>
            Your phone × Ubuntu
          </Text>

          <View style={{ width: 260, height: 260 }}>
            <Corner pos="tl" />
            <Corner pos="tr" />
            <Corner pos="bl" />
            <Corner pos="br" />
          </View>

          <View
            style={{
              marginTop: 44,
              paddingHorizontal: 20,
              paddingVertical: 12,
              borderRadius: 22,
              backgroundColor: 'rgba(255,255,255,0.10)',
              borderWidth: 1,
              borderColor: C.stroke,
            }}
          >
            <Text style={{ color: C.white, fontSize: 14, fontWeight: '600' }}>
              Point at the QR code on your desktop
            </Text>
          </View>
        </View>
      </View>
    );
  }

  /* ── Dashboard ── */
  return (
    <AppBackground>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 64,
          paddingBottom: 60,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 28,
            paddingHorizontal: 6,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 13 }}>
            <LinearGradient
              colors={ACCENT_GRADIENT}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                width: 46,
                height: 46,
                borderRadius: 16,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: '#fff', fontSize: 24, fontWeight: '900' }}>
                A
              </Text>
            </LinearGradient>

            <View>
              <Text
                style={{
                  color: C.text,
                  fontSize: 24,
                  fontWeight: '800',
                  letterSpacing: -0.5,
                }}
              >
                AXU
              </Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>
                Phone × Ubuntu
              </Text>
            </View>
          </View>

          <StatusPill label="Connected" />
        </View>

        {/* Battery hero */}
        <Glass strong style={{ borderRadius: 36 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <View>
              <Text style={{ color: C.muted, fontSize: 13 }}>Your phone</Text>
              <Text
                style={{
                  color: C.text,
                  fontSize: 18,
                  fontWeight: '700',
                  marginTop: 3,
                }}
              >
                Battery
              </Text>
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 16,
                backgroundColor: 'rgba(255,255,255,0.08)',
              }}
            >
              <Ionicons
                name={isCharging ? 'flash' : 'sync'}
                size={13}
                color={batteryColors[0]}
              />
              <Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>
                {isCharging ? 'Charging' : 'Syncing live'}
              </Text>
            </View>
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              marginTop: 26,
            }}
          >
            <Text
              style={{
                color: C.white,
                fontSize: 84,
                fontWeight: '800',
                letterSpacing: -4,
                lineHeight: 88,
              }}
            >
              {batteryPercentage ?? '--'}
            </Text>
            <Text
              style={{
                color: batteryColors[0],
                fontSize: 30,
                fontWeight: '700',
                marginBottom: 12,
                marginLeft: 4,
              }}
            >
              %
            </Text>
          </View>

          {/* Gradient charge bar */}
          <View
            style={{
              height: 18,
              borderRadius: 9,
              backgroundColor: 'rgba(255,255,255,0.10)',
              overflow: 'hidden',
              marginTop: 18,
            }}
          >
            <LinearGradient
              colors={batteryColors}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{
                width: `${level}%`,
                height: '100%',
                borderRadius: 9,
              }}
            />
          </View>

          <Text style={{ color: C.faint, fontSize: 12, marginTop: 14 }}>
            Shared with your desktop about every 15 minutes
          </Text>
        </Glass>

        {/* Clipboard */}
        <SectionTitle
          title="Universal clipboard"
          subtitle="Move text between your phone and Ubuntu"
        />

        <Glass>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <IconBubble name="clipboard-outline" color={C.accentA} />
              <Text style={{ color: C.text, fontWeight: '700', fontSize: 15 }}>
                Phone clipboard
              </Text>
            </View>

            <Text style={{ color: C.faint, fontSize: 12 }}>
              {clipboardTime || 'Not checked'}
            </Text>
          </View>

          <View
            style={{
              minHeight: 100,
              backgroundColor: 'rgba(0,0,0,0.30)',
              borderRadius: 20,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.08)',
              padding: 16,
              justifyContent: 'center',
            }}
          >
            <Text
              numberOfLines={4}
              style={{
                color: clipboardText ? C.text : C.faint,
                fontSize: 14,
                lineHeight: 21,
              }}
            >
              {clipboardText ||
                'Tap Read clipboard to see what you copied last.'}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
            <ActionButton
              title={readingClipboard ? 'Reading…' : 'Read clipboard'}
              icon="download-outline"
              onPress={readClipboard}
              secondary
            />
            <ActionButton
              title="Copy"
              icon="copy-outline"
              onPress={copyToPhone}
            />
          </View>

          <Text
            style={{
              color: C.faint,
              fontSize: 12,
              lineHeight: 18,
              marginTop: 14,
            }}
          >
            Your clipboard is only read when you tap Read clipboard.
            Automatic syncing to your desktop is not set up yet.
          </Text>
        </Glass>

        {/* Calls */}
        <SectionTitle
          title="Call activity"
          subtitle="Incoming and missed calls from your phone"
        />

        <Glass>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconBubble name="call-outline" color={C.accentB} />

            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>
                Call notifications
              </Text>
              <Text style={{ color: C.muted, fontSize: 13, marginTop: 3 }}>
                Alerts for incoming and missed calls
              </Text>
            </View>

            <View
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 12,
                backgroundColor: 'rgba(255,194,92,0.14)',
              }}
            >
              <Text
                style={{ color: C.amber, fontSize: 11, fontWeight: '700' }}
              >
                Setup needed
              </Text>
            </View>
          </View>

          <View
            style={{
              marginTop: 18,
              borderRadius: 20,
              backgroundColor: 'rgba(0,0,0,0.30)',
              padding: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Ionicons name="notifications-off-outline" size={18} color={C.faint} />
            <Text style={{ color: C.faint, fontSize: 13, flex: 1 }}>
              No call events yet. They will show here once call detection is
              connected.
            </Text>
          </View>
        </Glass>

        {/* Devices */}
        <SectionTitle title="Your devices" />

        <Glass>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconBubble name="desktop-outline" color={C.green} />

            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>
                Linux desktop
              </Text>
              <Text style={{ color: C.muted, fontSize: 13, marginTop: 3 }}>
                Paired with this phone
              </Text>
            </View>

            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: C.green,
                }}
              />
              <Text style={{ color: '#B6F5DD', fontSize: 13, fontWeight: '600' }}>
                Online
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', marginTop: 20 }}>
            <ActionButton
              title="Disconnect desktop"
              icon="unlink-outline"
              onPress={disconnectDesktop}
              secondary
              danger
            />
          </View>
        </Glass>

        <Text
          style={{
            color: C.faint,
            fontSize: 12,
            textAlign: 'center',
            marginTop: 34,
          }}
        >
          AXU • Your phone and desktop, connected
        </Text>
      </ScrollView>
    </AppBackground>
  );
};