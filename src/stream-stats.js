const finite = value => Number.isFinite(value) ? value : null;

export function connectionHealth(rtt, loss, congested = false, available = null) {
  const pressure = Number(congested) + Number(loss !== null && loss >= 0.025) + Number(rtt !== null && rtt >= 0.28);
  const bad = pressure >= 2 || (loss !== null && loss >= 0.09) || (rtt !== null && rtt >= 0.7);
  const observed = rtt !== null || loss !== null || available !== null || congested;
  const excellent = (rtt !== null || loss !== null) && (rtt ?? 0) < 0.12 && (loss ?? 0) < 0.01;
  return bad ? 'poor' : pressure ? 'unstable' : excellent ? 'excellent' : observed ? 'good' : null;
}

export function readReceiveStats(report, previous) {
  const entries = [...report.values()];
  const inbound = kind => entries.find(row => row.type === 'inbound-rtp' &&
    (row.kind ?? row.mediaType) === kind && !/\/(rtx|red|ulpfec|flexfec)/i.test(report.get(row.codecId)?.mimeType || ''));
  const video = inbound('video');
  const audio = inbound('audio');
  const transport = report.get(video?.transportId ?? audio?.transportId) || entries.find(row => row.type === 'transport');
  const pair = report.get(transport?.selectedCandidatePairId);
  const rtt = finite(pair?.currentRoundTripTime);
  const changed = video && previous?.id === video.id && video.timestamp > previous.timestamp;
  const delta = field => changed ? finite(video[field] - previous[field]) : null;
  const bytes = delta('bytesReceived');
  const decoded = delta('framesDecoded');
  const received = delta('packetsReceived');
  const lost = delta('packetsLost');
  const loss = received !== null && lost !== null && received >= 0 && lost >= 0 && received + lost > 0
    ? lost / (received + lost) : null;
  return { previous: video, metrics: {
    width: finite(video?.frameWidth), height: finite(video?.frameHeight),
    fps: finite(video?.framesPerSecond) ?? (decoded !== null && decoded >= 0 ? decoded * 1000 / (video.timestamp - previous.timestamp) : null),
    rate: bytes !== null && bytes >= 0 ? bytes * 8000 / (video.timestamp - previous.timestamp) : null,
    rtt, loss, health: connectionHealth(rtt, loss),
    codec: report.get(video?.codecId)?.mimeType,
    audioCodec: report.get(audio?.codecId)?.mimeType,
    dropped: finite(video?.framesDropped),
  } };
}

export function readStats(report, previous, upload) {
  const entries = [...report.values()];
  const outbound = kind => entries.find(row => row.type === 'outbound-rtp' && row.kind === kind &&
    !/\/(rtx|ulpfec|red)$/i.test(report.get(row.codecId)?.mimeType || ''));
  const video = outbound('video');
  const audio = outbound('audio');
  const remote = report.get(video?.remoteId);
  const transport = report.get(video?.transportId) || entries.find(row => row.type === 'transport');
  const pair = report.get(transport?.selectedCandidatePairId);
  const rtt = finite(remote?.roundTripTime) ?? finite(pair?.currentRoundTripTime);
  const loss = finite(remote?.fractionLost);
  const available = finite(pair?.availableOutgoingBitrate);
  const codec = row => report.get(row?.codecId)?.mimeType;
  const videoRate = video && previous?.id === video.id && video.timestamp > previous.timestamp &&
    video.bytesSent >= previous.bytesSent
    ? (video.bytesSent - previous.bytesSent) * 8000 / (video.timestamp - previous.timestamp) : null;
  let uploadDelta = null;
  // Count each ICE transport once. RTP and candidate-pair counters overlap it.
  for (const row of entries) {
    if (row.type !== 'transport' || !Number.isFinite(row.bytesSent)) continue;
    const last = upload.get(row.id);
    uploadDelta = (uploadDelta ?? 0) + (last === undefined || row.bytesSent < last ? row.bytesSent : row.bytesSent - last);
    upload.set(row.id, row.bytesSent);
  }
  const limitation = video?.qualityLimitationReason;
  const measuredFps = video && previous?.id === video.id && video.timestamp > previous.timestamp &&
    video.framesEncoded >= previous.framesEncoded
    ? (video.framesEncoded - previous.framesEncoded) * 1000 / (video.timestamp - previous.timestamp) : null;
  const fps = finite(video?.framesPerSecond) ?? measuredFps;
  const captureFps = finite(report.get(video?.mediaSourceId)?.framesPerSecond);
  const congested = (limitation === 'bandwidth' && (available === null || videoRate === null || available < videoRate * 1.5)) ||
    (available !== null && videoRate !== null && videoRate > available * 1.1);
  const health = connectionHealth(rtt, loss, congested, available);
  return { previous: video, uploadDelta, metrics: {
    width: video?.frameWidth, height: video?.frameHeight, fps, captureFps, videoRate,
    rtt, loss, available, limitation, health,
    videoCodec: codec(video), audioCodec: codec(audio),
  } };
}

export function adapt(state, metrics, limits) {
  const motion = Math.min(metrics.captureFps ?? 0, limits.maxFramerate);
  const cpu = metrics.limitation === 'cpu' && (motion === 0 || metrics.fps === null || metrics.fps < motion * 0.85);
  const adverse = cpu || ['poor', 'unstable'].includes(metrics.health);
  const stable = !cpu && ['excellent', 'good'].includes(metrics.health) &&
    (metrics.available === null || metrics.available >= Math.max(metrics.videoRate ?? 0, limits.maxBitrate * 0.6) * 1.2);
  // Samples every 3 s. Degrade after 6 s and recover only after 18 s of stability.
  state.bad = adverse ? Math.min(2, state.bad + 1) : 0;
  state.good = stable ? Math.min(6, state.good + 1) : 0;
  const level = state.bad >= 2 ? Math.min(4, state.level + 1) : state.good >= 6 ? Math.max(0, state.level - 1) : state.level;
  if (level !== state.level) {
    state.level = level;
    state.bad = state.good = 0;
  }
}
