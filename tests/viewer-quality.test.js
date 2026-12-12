import test from 'node:test';
import assert from 'node:assert/strict';
import {qualityOptions,peerLimits,videoSample} from '../src/viewer-quality.js';
import {profileFor} from '../src/preferences.js';
test('viewer cannot exceed host cap',()=>{
 const h=profileFor({quality:'720',fps:'30',bitrate:'0.6'});
 assert.deepEqual(qualityOptions(h),['480','720']);
 assert.deepEqual(peerLimits(h,{width:1280,height:720},'1080'),{maxBitrate:600000,maxFramerate:30,scaleResolutionDownBy:1});
 assert.equal(peerLimits(h,{width:1280,height:720},'480').scaleResolutionDownBy,1.5);
});
test('video bitrate and decoded FPS measured over the actual interval',()=>{
 const row={id:'video',type:'inbound-rtp',kind:'video',timestamp:2000,bytesReceived:250000,framesDecoded:60,frameWidth:1280,frameHeight:720};
 const {metrics}=videoSample(new Map([['video',row]]),{id:'video',timestamp:1000,bytesReceived:125000,framesDecoded:30});
 assert.deepEqual(metrics,{width:1280,height:720,fps:30,bitrate:1000000});
 assert.equal(videoSample(new Map([['video',row]]),null).metrics.bitrate,null);
});
