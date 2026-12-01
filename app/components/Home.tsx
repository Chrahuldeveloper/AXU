
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  ScrollView,
  Text,
  View,
  Pressable,
} from 'react-native';

import * as Battery from 'expo-battery';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
);

const BACKGROUND_TASK_NAME = 'SAVE_BATTERY_INFO';

const BG = '#070A0F';
const CARD = '#0D131B';
const BORDER = '#202B38';
const RED = '#F04444';
const MUTED = '#8190A3';
const WHITE = '#F5F7FA';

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

function Panel({ children, style = {} }: any) {
  return (
    <View
      style={{
        backgroundColor: CARD,
        borderWidth: 1,
        borderColor: BORDER,
        borderRadius: 22,
        padding: 17,
        ...style,
      }}
    >
      {children}
    </View>
  );
}

function Heading({ title, subtitle }: any) {
  return (
    <View style={{ marginBottom: 13 }}>
      <Text style={{ color: WHITE, fontSize: 16, fontWeight: '700' }}>
        {title}
      </Text>
      {!!subtitle && (
        <Text style={{ color: MUTED, fontSize: 12, marginTop: 4 }}>
          {subtitle}
        </Text>
      )}
    </View>
  );
}

function ActionButton({ title, onPress, secondary = false }: any) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 46,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: secondary ? '#151E29' : RED,
        borderWidth: secondary ? 1 : 0,
        borderColor: BORDER,
        paddingHorizontal: 10,
      }}
    >
      <Text style={{ color: WHITE, fontWeight: '700', fontSize: 12 }}>
        {title}
      </Text>
    </Pressable>
  );
}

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

  // Read phone clipboard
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
            await AsyncStorage.multiRemove([
              'widget-id',
              'scanned',
            ]);

            scannedRef.current = false;
            setIsSetupComplete(false);
          },
        },
      ]
    );
  };

  if (isChecking) {
    return <View style={{ flex: 1, backgroundColor: BG }} />;
  }

  if (!isSetupComplete && !permission?.granted) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: BG,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 30,
        }}
      >
        <Text style={{ color: WHITE, fontSize: 24, fontWeight: '800' }}>
          Camera permission
        </Text>

        <Text
          style={{
            color: MUTED,
            textAlign: 'center',
            marginVertical: 20,
            lineHeight: 21,
          }}
        >
          Allow camera access to scan the QR code displayed on your Ubuntu
          desktop.
        </Text>

        <ActionButton title="Allow camera" onPress={requestPermission} />
      </View>
    );
  }

  if (!isSetupComplete) {
    return (
      <View style={{ flex: 1, backgroundColor: BG }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handleBarcodeScanned}
        />

        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: WHITE, fontSize: 30, fontWeight: '900' }}>
            AXU
          </Text>

          <Text style={{ color: '#C2CBD6', marginTop: 8, marginBottom: 35 }}>
            Your phone × Ubuntu
          </Text>

          <View
            style={{
              width: 255,
              height: 255,
              borderWidth: 2,
              borderColor: RED,
              borderRadius: 28,
            }}
          />

          <Text style={{ color: WHITE, marginTop: 28, fontSize: 13 }}>
            Scan your desktop QR code
          </Text>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: BG }}
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: 22,
        paddingBottom: 40,
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* HEADER */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 25,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <View
            style={{
              width: 42,
              height: 42,
              borderRadius: 14,
              backgroundColor: '#291416',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: RED, fontSize: 23, fontWeight: '900' }}>
              A
            </Text>
          </View>

          <View>
            <Text style={{ color: WHITE, fontSize: 19, fontWeight: '800' }}>
              AXU
            </Text>
            <Text style={{ color: MUTED, fontSize: 11 }}>
              Phone × Ubuntu
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            backgroundColor: '#102019',
            borderRadius: 20,
            paddingHorizontal: 12,
            paddingVertical: 8,
          }}
        >
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 5,
              backgroundColor: '#35D39A',
            }}
          />
          <Text style={{ color: '#A9D9C4', fontSize: 11 }}>
            Connected
          </Text>
        </View>
      </View>

      <Panel style={{ padding: 20 }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
          }}
        >
          <View>
            <Text style={{ color: MUTED, fontSize: 11 }}>
              YOUR PHONE
            </Text>
            <Text
              style={{
                color: WHITE,
                fontSize: 17,
                fontWeight: '700',
                marginTop: 5,
              }}
            >
              Battery status
            </Text>
          </View>

          <Text style={{ color: RED, fontSize: 11, fontWeight: '700' }}>
            {isCharging ? 'CHARGING' : 'LIVE'}
          </Text>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 25,
          }}
        >
          <View
            style={{
              width: 76,
              height: 126,
              borderRadius: 19,
              borderWidth: 2,
              borderColor: RED,
              padding: 6,
              justifyContent: 'flex-end',
              marginRight: 22,
            }}
          >
            <View
              style={{
                height: `${batteryPercentage ?? 0}%`,
                minHeight: batteryPercentage ? 4 : 0,
                backgroundColor: RED,
                borderRadius: 11,
              }}
            />
          </View>

          <View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <Text
                style={{
                  color: WHITE,
                  fontSize: 58,
                  fontWeight: '700',
                  letterSpacing: -3,
                }}
              >
                {batteryPercentage ?? '--'}
              </Text>

              <Text
                style={{
                  color: RED,
                  fontSize: 23,
                  marginTop: 12,
                }}
              >
                %
              </Text>
            </View>

            <Text style={{ color: MUTED, fontSize: 12 }}>
              {isCharging ? 'Charging now' : 'On battery'}
            </Text>
          </View>
        </View>

        <View
          style={{
            height: 6,
            borderRadius: 5,
            backgroundColor: '#202A36',
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              width: `${batteryPercentage ?? 0}%`,
              height: 6,
              backgroundColor: RED,
            }}
          />
        </View>

        <Text style={{ color: MUTED, fontSize: 11, marginTop: 10 }}>
          Battery information from your phone
        </Text>
      </Panel>

      <View style={{ marginTop: 25 }}>
        <Heading
          title="Universal clipboard"
          subtitle="Move text between your phone and Ubuntu"
        />

        <Panel>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              marginBottom: 13,
            }}
          >
            <Text style={{ color: WHITE, fontWeight: '700', fontSize: 13 }}>
              Phone clipboard
            </Text>

            <Text style={{ color: MUTED, fontSize: 10 }}>
              {clipboardTime || 'Not checked'}
            </Text>
          </View>

          <View
            style={{
              minHeight: 90,
              backgroundColor: '#080D13',
              borderRadius: 14,
              borderWidth: 1,
              borderColor: BORDER,
              padding: 13,
              justifyContent: 'center',
            }}
          >
            <Text
              numberOfLines={4}
              style={{
                color: clipboardText ? WHITE : '#66768A',
                fontSize: 12,
                lineHeight: 19,
              }}
            >
              {clipboardText ||
                'Your copied text will appear here when you read your clipboard.'}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 13 }}>
            <ActionButton
              title={readingClipboard ? 'Reading...' : 'Read clipboard'}
              onPress={readClipboard}
              secondary
            />

            <ActionButton
              title="Copy on phone"
              onPress={copyToPhone}
            />
          </View>

          <Text
            style={{
              color: MUTED,
              fontSize: 10,
              lineHeight: 16,
              marginTop: 12,
            }}
          >
            Clipboard access happens when you tap Read clipboard. Automatic
            phone-to-desktop syncing needs a shared backend channel.
          </Text>
        </Panel>
      </View>

      <View style={{ marginTop: 25 }}>
        <Heading
          title="Call activity"
          subtitle="Incoming and missed calls from your phone"
        />

        <Panel>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View
              style={{
                width: 43,
                height: 43,
                borderRadius: 14,
                backgroundColor: '#171D27',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: WHITE, fontSize: 20 }}>☎</Text>
            </View>

            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ color: WHITE, fontSize: 13, fontWeight: '700' }}>
                Call notifications
              </Text>

              <Text style={{ color: MUTED, fontSize: 11, marginTop: 4 }}>
                Incoming and missed call alerts
              </Text>
            </View>

            <Text style={{ color: '#E6B66A', fontSize: 10 }}>
              SETUP NEEDED
            </Text>
          </View>

          <View
            style={{
              height: 1,
              backgroundColor: BORDER,
              marginVertical: 16,
            }}
          />

          <Text style={{ color: MUTED, fontSize: 12, lineHeight: 19 }}>
            Call activity will appear here once Android call detection is
            connected.
          </Text>

          <View
            style={{
              marginTop: 14,
              borderRadius: 13,
              backgroundColor: '#080D13',
              padding: 14,
            }}
          >
            <Text style={{ color: '#68798D', fontSize: 11 }}>
              No call events received yet
            </Text>
          </View>
        </Panel>
      </View>

      <View style={{ marginTop: 25 }}>
        <Heading title="Your devices" />

        <Panel>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View
              style={{
                width: 43,
                height: 43,
                borderRadius: 14,
                backgroundColor: '#171D27',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: WHITE, fontSize: 20 }}>▣</Text>
            </View>

            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ color: WHITE, fontSize: 13, fontWeight: '700' }}>
                Linux desktop
              </Text>

              <Text style={{ color: MUTED, fontSize: 11, marginTop: 4 }}>
                Paired with this phone
              </Text>
            </View>

            <Text style={{ color: '#35D39A', fontSize: 11 }}>
              ● Online
            </Text>
          </View>

          <View style={{ marginTop: 17 }}>
            <ActionButton
              title="Disconnect desktop"
              onPress={disconnectDesktop}
              secondary
            />
          </View>
        </Panel>
      </View>

      <Text
        style={{
          color: '#4F5D6E',
          fontSize: 10,
          textAlign: 'center',
          marginTop: 28,
        }}
      >
        AXU • Your phone and desktop, connected
      </Text>
    </ScrollView>
  );
};
