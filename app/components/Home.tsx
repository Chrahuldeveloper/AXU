
import React, { useEffect, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { cssInterop } from 'nativewind';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeInUp,
  ZoomIn,
  ZoomOut,
  SlideInDown,
  SlideOutDown,
  LinearTransition,
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
  Easing,
} from 'react-native-reanimated';

import { Skia, AlphaType, ColorType } from '@shopify/react-native-skia';
import { models, useImageEmbedder } from 'react-native-executorch';
import type { ImageBuffer } from 'react-native-executorch/cv';


cssInterop(LinearGradient, { className: 'style' });

const SERIF = 'ios:font-[Georgia] android:font-[serif]';

const C = {
  bg: '#080810',
  surface: '#11111E',
  surface2: '#191829',
  white: '#F5F2FF',
  muted: '#85819D',
  purple: '#A78BFA',
  violet: '#8055F6',
  lavender: '#D7C8FF',
};


const Background = () => {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, {
        duration: 6000,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );
  }, []);

  const glowStyle = useAnimatedStyle(() => ({
    opacity: 0.15 + pulse.value * 0.22,
    transform: [{ scale: 0.9 + pulse.value * 0.18 }],
  }));

  return (
    <View pointerEvents="none" className="absolute inset-0">
      <LinearGradient
        colors={['#141126', '#090912', '#07070D']}
        locations={[0, 0.48, 1]}
        className="absolute inset-0"
      />

      <Animated.View
        style={glowStyle}
        className="absolute -top-40 -left-36 h-[480px] w-[480px] rounded-full"
      >
        <LinearGradient
          colors={[
            'rgba(128,85,246,0.6)',
            'rgba(100,80,220,0.12)',
            'transparent',
          ]}
          className="h-full w-full rounded-full"
        />
      </Animated.View>

      <View className="absolute -bottom-48 -right-40 h-[480px] w-[480px] rounded-full">
        <LinearGradient
          colors={[
            'rgba(93,65,190,0.2)',
            'rgba(55,55,140,0.06)',
            'transparent',
          ]}
          className="h-full w-full rounded-full"
        />
      </View>

      <LinearGradient
        colors={[
          'transparent',
          'rgba(0,0,0,0.05)',
          'rgba(0,0,0,0.35)',
        ]}
        className="absolute inset-0"
      />
    </View>
  );
};


const Header = () => (
  <Animated.View
    entering={FadeInDown.duration(650)}
    className="flex-row items-center justify-between px-6 pt-3"
  >
    <View>
      <Text
        className={`text-[30px] tracking-[-1px] text-[#F5F2FF] ${SERIF}`}
      >
        Parallax<Text className="text-[#A78BFA]">.</Text>
      </Text>

      <Text className="mt-0.5 text-[9px] font-bold tracking-[3px] text-white/35">
        EXPLORE YOUR VISUAL WORLD
      </Text>
    </View>

    <View className="flex-row items-center gap-2 rounded-full border border-[#A78BFA]/20 bg-[#A78BFA]/[0.07] px-3.5 py-2.5">
      <View className="h-1.5 w-1.5 rounded-full bg-[#A78BFA]" />

      <Ionicons
        name="shield-checkmark-outline"
        size={13}
        color="#BCA8FF"
      />

      <Text className="text-[10px] font-bold tracking-wider text-[#D7C8FF]">
        PRIVATE
      </Text>
    </View>
  </Animated.View>
);


const Orb = ({ onPress }: { onPress: () => void }) => {
  const pulse = useSharedValue(1);
  const rotate = useSharedValue(0);
  const breathe = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 2200 }),
        withTiming(0.96, { duration: 2200 })
      ),
      -1,
      true
    );

    rotate.value = withRepeat(
      withTiming(360, {
        duration: 18000,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    breathe.value = withRepeat(
      withTiming(1, { duration: 3000 }),
      -1,
      true
    );
  }, []);

  const orbStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotate.value}deg` }],
  }));

  const glowStyle = useAnimatedStyle(() => ({
    opacity: 0.15 + breathe.value * 0.3,
    transform: [{ scale: 0.9 + breathe.value * 0.2 }],
  }));

  return (
    <View className="h-[280px] w-[280px] items-center justify-center">

      <Animated.View
        style={glowStyle}
        className="absolute h-[250px] w-[250px] rounded-full bg-[#8959FF]/20"
      />

      <Animated.View
        style={ringStyle}
        className="absolute h-[260px] w-[260px] rounded-full border border-[#A78BFA]/15"
      >
        <View className="absolute left-1/2 top-0 h-2 w-2 rounded-full bg-[#D7C8FF]" />
        <View className="absolute bottom-5 right-5 h-1.5 w-1.5 rounded-full bg-[#8055F6]" />
      </Animated.View>

      <View className="absolute h-[220px] w-[220px] rounded-full border border-white/[0.06]" />
      <View className="absolute h-[185px] w-[185px] rounded-full border border-[#A78BFA]/20" />

      <Animated.View
        style={orbStyle}
        className="h-[145px] w-[145px] items-center justify-center rounded-full"
      >
        <Pressable onPress={onPress}>
          <LinearGradient
            colors={['#E0D3FF', '#A78BFA', '#7145DC']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            className="h-[145px] w-[145px] items-center justify-center rounded-full"
            style={{
              shadowColor: '#8959FF',
              shadowOpacity: 0.55,
              shadowRadius: 40,
              elevation: 20,
            }}
          >
            <View className="absolute inset-2 rounded-full border border-white/30" />

            <Ionicons
              name="images-outline"
              size={43}
              color="#171025"
            />

            <View className="mt-1">
              <Ionicons name="add" size={19} color="#171025" />
            </View>
          </LinearGradient>
        </Pressable>
      </Animated.View>

      <View className="absolute right-7 top-10 h-2 w-2 rounded-full bg-[#A78BFA]/80" />
      <View className="absolute bottom-10 left-7 h-1.5 w-1.5 rounded-full bg-white/50" />
    </View>
  );
};


const Empty = ({ onPick }: { onPick: () => void }) => (
  <View className="flex-1 px-6 pb-8 pt-12">

    <Animated.View entering={FadeInDown.delay(100).springify()}>
      <Text className="text-[10px] font-bold tracking-[3px] text-[#A78BFA]">
        SOMETHING BEAUTIFUL STARTS HERE
      </Text>

      <Text
        className={`mt-5 text-[49px] leading-[54px] tracking-[-2px] text-[#F5F2FF] ${SERIF}`}
      >
        Every image{"\n"}
        has a <Text className="text-[#B99DFF]">story.</Text>
      </Text>

      <Text className="mt-4 max-w-[285px] text-[14px] leading-[23px] text-[#85819D]">
        Bring your photos together. Discover patterns, memories and connections you never noticed.
      </Text>
    </Animated.View>

    <Animated.View
      entering={FadeIn.delay(300).duration(900)}
      className="flex-1 items-center justify-center"
    >
      <Orb onPress={onPick} />

      <Text className={`mt-1 text-[25px] text-[#F5F2FF] ${SERIF}`}>
        Create your universe
      </Text>

      <Text className="mt-2 text-[11px] tracking-widest text-white/35">
        YOUR IMAGES. YOUR WORLD.
      </Text>

      <Pressable
        onPress={onPick}
        className="mt-7 overflow-hidden rounded-full active:scale-95"
      >
        <LinearGradient
          colors={['#C7B2FF', '#9572F6', '#754CE0']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          className="flex-row items-center gap-3 rounded-full px-7 py-4"
        >
          <Ionicons name="add" size={20} color="#100C1C" />

          <Text className="text-[13px] font-extrabold tracking-wide text-[#100C1C]">
            Select your images
          </Text>

          <Ionicons name="arrow-forward" size={16} color="#100C1C" />
        </LinearGradient>
      </Pressable>
    </Animated.View>

    <Animated.View
      entering={FadeInUp.delay(700)}
      className="flex-row items-center justify-center gap-5"
    >
      {['PHOTOS', 'MOMENTS', 'MEMORIES'].map((item) => (
        <Text
          key={item}
          className="text-[9px] font-bold tracking-[1.5px] text-white/25"
        >
          {item}
        </Text>
      ))}
    </Animated.View>

    <View className="mt-4 flex-row items-center justify-center gap-2">
      <Ionicons name="lock-closed-outline" size={11} color="#A78BFA" />

      <Text className="text-[10px] text-white/30">
        Your images stay on this device
      </Text>
    </View>
  </View>
);


const Tile = ({
  uri,
  onRemove,
  index,
}: {
  uri: string;
  onRemove: () => void;
  index: number;
}) => (
  <Animated.View
    entering={ZoomIn.delay(Math.min(index, 10) * 60).springify().damping(16)}
    exiting={ZoomOut.duration(180)}
    layout={LinearTransition.springify().damping(18)}
    className="flex-1 overflow-hidden rounded-[25px] border border-white/10 bg-[#171525]"
  >
    <Image
      source={{ uri }}
      className="h-full w-full"
      resizeMode="cover"
    />

    <LinearGradient
      pointerEvents="none"
      colors={['rgba(0,0,0,0.2)', 'transparent', 'rgba(0,0,0,0.25)']}
      className="absolute inset-0"
    />

    <Pressable
      onPress={onRemove}
      hitSlop={10}
      className="absolute right-2 top-2 h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/60 active:scale-90"
    >
      <Ionicons name="close" size={16} color="white" />
    </Pressable>
  </Animated.View>
);


const AddTile = ({ onPress }: { onPress: () => void }) => (
  <Pressable
    onPress={onPress}
    className="flex-1 items-center justify-center rounded-[25px] border border-dashed border-[#A78BFA]/35 bg-[#A78BFA]/[0.045] active:bg-[#A78BFA]/[0.12]"
  >
    <View className="h-12 w-12 items-center justify-center rounded-full border border-[#A78BFA]/30 bg-[#A78BFA]/10">
      <Ionicons name="add" size={27} color="#B99DFF" />
    </View>

    <Text className="mt-3 text-[10px] font-bold tracking-wider text-[#B99DFF]/75">
      ADD MORE
    </Text>
  </Pressable>
);


type Item = string | 'add';

const Cell = ({
  children,
  index,
}: {
  children: React.ReactNode;
  index: number;
}) => (
  <Animated.View
    entering={ZoomIn.delay(Math.min(index, 10) * 55).springify()}
    exiting={ZoomOut.duration(150)}
    layout={LinearTransition.springify().damping(18)}
    className="flex-1 p-1"
  >
    {children}
  </Animated.View>
);

const Selection = ({
  images,
  onAdd,
  onRemove,
  onClear,
}: {
  images: string[];
  onAdd: () => void;
  onRemove: (uri: string) => void;
  onClear: () => void;
}) => {
  const items: Item[] = [...images, 'add'];

  const show = (item: Item) =>
    item === 'add' ? (
      <AddTile onPress={onAdd} />
    ) : (
      <Tile
        uri={item}
        index={images.indexOf(item)}
        onRemove={() => onRemove(item)}
      />
    );

  return (
    <Animated.View entering={FadeIn.duration(350)} className="flex-1">

      <View className="flex-row items-end justify-between px-6 pb-5 pt-9">

        <View>
          <Text className="text-[9px] font-bold tracking-[3px] text-[#A78BFA]">
            YOUR COLLECTION
          </Text>

          <View className="mt-1 flex-row items-baseline gap-2">
            <Animated.Text
              key={images.length}
              entering={FadeInUp.springify()}
              className={`text-[66px] leading-[72px] text-[#F5F2FF] ${SERIF}`}
            >
              {images.length.toString().padStart(2, '0')}
            </Animated.Text>

            <Text className="text-[12px] text-[#85819D]">
              {images.length === 1 ? 'image selected' : 'images selected'}
            </Text>
          </View>
        </View>

        <Pressable onPress={onClear} hitSlop={12} className="mb-3">
          <Text className="text-[11px] font-semibold text-[#B99DFF]/70">
            Clear all
          </Text>
        </Pressable>
      </View>

      <View className="mx-6 mb-3 flex-row items-center">
        <Text className="text-[9px] font-bold tracking-[2px] text-white/30">
          SELECTED IMAGES
        </Text>

        <View className="mx-4 h-px flex-1 bg-white/[0.08]" />

        <Ionicons name="grid-outline" size={14} color="#A78BFA" />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-5 pb-48"
      >
        <View className="flex-row">
          <View className="w-2/3">
            <Cell index={0}>
              <View className="aspect-square">
                {show(items[0])}
              </View>
            </Cell>
          </View>

          <View className="w-1/3">
            {[1, 2].map((n) =>
              items[n] ? (
                <Cell key={items[n]} index={n}>
                  <View className="aspect-square">
                    {show(items[n])}
                  </View>
                </Cell>
              ) : null
            )}
          </View>
        </View>

        <View className="flex-row flex-wrap">
          {items.slice(3).map((item, index) => (
            <View key={item} className="aspect-square w-1/3">
              <Cell index={index + 3}>
                {show(item)}
              </Cell>
            </View>
          ))}
        </View>

        <View className="mx-2 mt-5 flex-row items-center gap-2">
          <Ionicons name="sparkles" size={14} color="#A78BFA" />

          <Text className="text-[11px] text-white/35">
            Your universe is coming together.
          </Text>
        </View>
      </ScrollView>
    </Animated.View>
  );
};


const BottomBar = ({
  images,
  onContinue,
}: {
  images: string[];
  onContinue: () => void;
}) => (
  <Animated.View
    entering={SlideInDown.springify().damping(16)}
    exiting={SlideOutDown.duration(200)}
    className="absolute inset-x-4 bottom-7"
  >
    <View
      className="flex-row items-center rounded-[29px] border border-[#B99DFF]/20 bg-[#171525]/95 py-3 pl-4 pr-3"
      style={{
        shadowColor: '#8055F6',
        shadowOpacity: 0.18,
        shadowRadius: 25,
        elevation: 18,
      }}
    >
      <View className="flex-row items-center">
        {images.slice(0, 3).map((uri, i) => (
          <Image
            key={uri}
            source={{ uri }}
            className="h-11 w-11 rounded-full border-2 border-[#171525]"
            style={{
              marginLeft: i === 0 ? 0 : -15,
              zIndex: 3 - i,
            }}
          />
        ))}

        {images.length > 3 && (
          <View className="ml-[-12px] h-11 w-11 items-center justify-center rounded-full border-2 border-[#171525] bg-[#302749]">
            <Text className="text-[10px] font-bold text-white">
              +{images.length - 3}
            </Text>
          </View>
        )}
      </View>

      <View className="ml-3 flex-1">
        <Text className="text-[14px] font-bold text-[#F5F2FF]">
          {images.length} {images.length === 1 ? 'image' : 'images'}
        </Text>

        <Text className="mt-0.5 text-[9px] font-bold tracking-wider text-white/35">
          READY TO EXPLORE
        </Text>
      </View>

      <Pressable
        onPress={onContinue}
        className="overflow-hidden rounded-full active:scale-95"
      >
        <LinearGradient
          colors={['#D6C5FF', '#A78BFA', '#8055F6']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          className="h-[51px] flex-row items-center gap-2 px-5"
        >
          <Text className="text-[12px] font-extrabold text-[#100B1B]">
            Continue
          </Text>

          <Ionicons name="arrow-forward" size={16} color="#100B1B" />
        </LinearGradient>
      </Pressable>
    </View>
  </Animated.View>
);


export const Home = () => {

  const [images, setImages] = useState<string[]>([]);

  const embedder = useImageEmbedder(
    models.imageEmbeddings.CLIP_VIT_BASE_PATCH32.DEFAULT
  );

  const hasImages = images.length > 0;

  const pickImages = async () => {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 0,
      quality: 1,
    });

    if (res.canceled) return;

    const selected = res.assets.map((a) => a.uri);

    setImages((prev) => [
      ...prev,
      ...selected.filter((uri) => !prev.includes(uri)),
    ]);

    await Haptics.notificationAsync(
      Haptics.NotificationFeedbackType.Success
    );
  };

  const remove = (uri: string) => {
    Haptics.selectionAsync();
    setImages((prev) => prev.filter((item) => item !== uri));
  };

  const clear = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setImages([]);
  };



  const uriToBuffer = async (uri: string): Promise<ImageBuffer> => {
    const data = await Skia.Data.fromURI(uri);
    const img = Skia.Image.MakeImageFromEncoded(data);

    if (!img) {
      throw new Error(`Failed to decode image: ${uri}`);
    }

    const width = img.width();
    const height = img.height();

    const pixels = img.readPixels(0, 0, {
      width,
      height,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Unpremul,
    });

    if (!pixels) {
      throw new Error('Failed to read image pixels');
    }

    return {
      data: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
      width,
      height,
      format: 'rgba',
      layout: 'hwc',
    };
  };


  const continueAction = async () => {
    try {
      if (!embedder.isReady || !embedder.embed) {
        console.log('Model still loading...');
        return;
      }

      const embeddings: Float32Array[] = [];

      for (const uri of images) {
        const imageBuffer = await uriToBuffer(uri);
        const vector = await embedder.embed(imageBuffer);

        console.log('Embedding dimensions:', vector.length);

        console.log('First 5 values:', Array.from(vector.slice(0, 5)));

        embeddings.push(vector);
      }

      console.log('Total embeddings:', embeddings.length);
    } catch (error) {
      console.error('Embedding failed:', error);
    }
  };

  return (
    <View className="flex-1 bg-[#080810] pt-14">

      <Background />

      <Header />

      {hasImages ? (
        <Selection
          images={images}
          onAdd={pickImages}
          onRemove={remove}
          onClear={clear}
        />
      ) : (
        <Empty onPick={pickImages} />
      )}

      {hasImages && (
        <BottomBar
          images={images}
          onContinue={continueAction}
        />
      )}
    </View>
  );
};
