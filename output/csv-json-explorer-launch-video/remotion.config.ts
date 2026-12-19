import { Config } from '@remotion/cli/config';

// Frame capture and encoding: H.264, 4:2:0, BT.709 limited range. Plays everywhere
// (browsers, phones, social apps) with correct colours.
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(95);
Config.setCodec('h264');
Config.setCrf(18);
Config.setX264Preset('slow');
Config.setPixelFormat('yuv420p');
Config.setColorSpace('bt709');
Config.setAudioCodec('aac');
Config.setAudioBitrate('192k');
Config.setOverwriteOutput(true);
