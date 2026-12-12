import test from 'node:test';
import assert from 'node:assert/strict';
import {preferences,profileFor} from '../src/preferences.js';
test('defaults keep the original 1080p60 8 Mbps profile',()=>assert.deepEqual(profileFor({}),{width:1920,height:1080,fps:60,bitrate:8000000}));
test('720p30 matches the V1 bitrate',()=>assert.deepEqual(profileFor({quality:'720',fps:'30'}),{width:1280,height:720,fps:30,bitrate:3000000}));
test('weak connection profile',()=>assert.equal(profileFor({quality:'480',fps:'30',bitrate:'0.6'}).bitrate,600000));
test('invalid quality and bitrate fall back safely',()=>assert.deepEqual(preferences({quality:'2160',fps:'999',bitrate:'100',audio:false}),{quality:'1080',fps:'60',bitrate:'auto',audio:false}));
