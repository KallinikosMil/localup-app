import { Alert } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { Translations } from '@shared/i18n/translationKeys';

// Asking for a photo: camera or library, in one place.
//
// It lived twice and disagreed with itself. Onboarding called
// launchImageLibraryAsync with NO permission request at all — on a denial
// it simply returned nothing and the screen looked broken — while Edit
// profile asked properly. Neither offered the camera, although the
// onboarding screen has said "Camera or library" under the button since
// the day it was written. This is that promise, kept.
//
// Returns the chosen asset, or null for every way of not getting one:
// cancelled the sheet, cancelled the picker, refused the permission.
// Callers do not need to tell those apart — in all of them the right
// behaviour is to leave the screen exactly as it was.

type PickOptions = {
  t: (key: string) => string;
  // Onboarding crops to 3:4 because that photo becomes a portrait hero in
  // the deck. Edit profile does not, because the grid there shows what
  // was uploaded.
  allowsEditing?: boolean;
  aspect?: [number, number];
};

// Phone cameras hand back 3000-4000px images, and ImagePicker's own
// `quality` re-encodes them without ever resizing. Measured across the
// bucket, that left photos averaging 515kB — to fill a deck card about
// 400px wide, twenty new faces at a time. Shrinking at the source is the
// only lever that reaches every screen which later renders the photo.
//
// 1080px on the LONG edge is still more than the full-screen profile
// hero can show on any phone, at roughly a quarter of the bytes. The
// picker stays at full quality on purpose: one lossy step, taken here
// after the downscale, keeps more detail than two taken either side of
// it.
const SOURCE_QUALITY = 1;
const MAX_EDGE = 1080;
const COMPRESS = 0.7;

const shrink = async (asset: ImagePicker.ImagePickerAsset | null) => {
  if (!asset) return null;

  // Already small enough — re-encoding would only throw detail away.
  const longEdge = Math.max(asset.width, asset.height);
  if (!longEdge || longEdge <= MAX_EDGE) return asset;

  try {
    const rendered = await ImageManipulator.manipulate(asset.uri)
      .resize(
        asset.width >= asset.height
          ? { width: MAX_EDGE }
          : { height: MAX_EDGE },
      )
      .renderAsync();
    const saved = await rendered.saveAsync({
      compress: COMPRESS,
      format: SaveFormat.JPEG,
    });
    return {
      ...asset,
      uri: saved.uri,
      width: saved.width,
      height: saved.height,
      mimeType: 'image/jpeg',
    };
  } catch {
    // Never block someone from adding a photo over a failed
    // optimisation. The upload path takes the original perfectly well;
    // it just costs more to serve.
    return asset;
  }
};

const denied = (t: PickOptions['t'], title: string, body: string) => {
  Alert.alert(t(title), t(body));
  return null;
};

const fromCamera = async ({ t, allowsEditing, aspect }: PickOptions) => {
  // The camera permission is requested HERE, on the tap that needs it,
  // rather than at launch. A dating app asking for the camera before it
  // has explained why is the request people refuse.
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    return denied(
      t,
      Translations.PHOTO_CAMERA_DENIED_TITLE,
      Translations.PHOTO_CAMERA_DENIED_BODY,
    );
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: 'images',
    allowsEditing,
    aspect,
    quality: SOURCE_QUALITY,
  });
  return result.canceled ? null : shrink(result.assets[0] ?? null);
};

const fromLibrary = async ({ t, allowsEditing, aspect }: PickOptions) => {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    return denied(
      t,
      Translations.PHOTO_LIBRARY_DENIED_TITLE,
      Translations.PHOTO_LIBRARY_DENIED_BODY,
    );
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: 'images',
    allowsEditing,
    aspect,
    quality: SOURCE_QUALITY,
  });
  return result.canceled ? null : shrink(result.assets[0] ?? null);
};

export const pickPhoto = (
  options: PickOptions,
): Promise<ImagePicker.ImagePickerAsset | null> =>
  // An Alert rather than a custom sheet: this is a two-option choice on
  // top of a screen the person is in the middle of, and the platform's
  // own dialog is the one their screen reader and their muscle memory
  // already know.
  new Promise(resolve => {
    Alert.alert(
      options.t(Translations.PHOTO_PICK_TITLE),
      undefined,
      [
        {
          text: options.t(Translations.PHOTO_PICK_CAMERA),
          onPress: () => resolve(fromCamera(options)),
        },
        {
          text: options.t(Translations.PHOTO_PICK_LIBRARY),
          onPress: () => resolve(fromLibrary(options)),
        },
        {
          text: options.t(Translations.PHOTO_PICK_CANCEL),
          style: 'cancel',
          // Dismissing has to resolve too. A promise left hanging here
          // would leave a caller's "uploading" flag on forever.
          onPress: () => resolve(null),
        },
      ],
      { onDismiss: () => resolve(null) },
    );
  });
