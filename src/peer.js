export function createPeer(send, onError, relayServers = []) {
  const stun = import.meta.env?.VITE_STUN_URL || 'stun:stun.l.google.com:19302';
  const connection = new RTCPeerConnection({ iceServers: [{ urls: stun }, ...relayServers], iceTransportPolicy: 'all' });
  let pending = [];
  let work = Promise.resolve();
  let descriptionSent = false;
  let outgoing = [];

  function sendCandidate(candidate) {
    // A missed trickle must not close an established connection.
    void send('ice', candidate).catch(() => {});
  }

  connection.onicecandidate = ({ candidate }) => {
    if (!candidate?.candidate) return;
    const value = candidate.toJSON();
    if (descriptionSent) sendCandidate(value);
    else if (outgoing.length < 256) outgoing.push(value);
  };

  return {
    connection,
    async sendDescription(type, description) {
      await send(type, description);
      if (connection.signalingState === 'closed') return;
      descriptionSent = true;
      const candidates = outgoing;
      outgoing = [];
      for (const candidate of candidates) sendCandidate(candidate);
    },
    enqueue(task) {
      work = work.then(() => {
        if (connection.signalingState !== 'closed') return task();
      }).catch(onError);
      return work;
    },
    async remote(description) {
      await connection.setRemoteDescription(description);
      for (const candidate of pending) await connection.addIceCandidate(candidate);
      pending = [];
    },
    async ice(candidate) {
      if (connection.remoteDescription) await connection.addIceCandidate(candidate);
      else if (pending.length < 256) pending.push(candidate);
    },
    close() {
      connection.onicecandidate = null;
      connection.close();
      pending = [];
      outgoing = [];
    },
  };
}
