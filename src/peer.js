export function createPeer(send, onError) {
  const stun = import.meta.env?.VITE_STUN_URL || 'stun:stun.l.google.com:19302';
  const connection = new RTCPeerConnection({ iceServers: [{ urls: stun }] });
  let pending = [];
  let work = Promise.resolve();

  connection.onicecandidate = ({ candidate }) => {
    // A missed trickle during a signaling outage must not tear down an established stream.
    if (candidate?.candidate) send('ice', candidate.toJSON()).catch(() => {});
  };

  return {
    connection,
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
    },
  };
}
