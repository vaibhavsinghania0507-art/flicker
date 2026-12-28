// app.js - starts everything and moves between the three screens.
import { $ } from './util.js';
import { setupSender, openSender, closeSender } from './sender.js';
import { setupReceiver, openReceiver, closeReceiver } from './receiver.js';
import { unlockAudio } from './chime.js';

function show(id) {
  for (const screen of document.querySelectorAll('.screen')) screen.hidden = screen.id !== id;
  window.scrollTo(0, 0);
}

setupSender();
setupReceiver();

$('go-send').onclick = () => { unlockAudio(); show('send'); openSender(); };
$('go-receive').onclick = () => { unlockAudio(); show('receive'); openReceiver(); };
for (const button of document.querySelectorAll('.back')) {
  button.onclick = () => { closeSender(); closeReceiver(); show('home'); };
}

// The service worker saves the app on the device, so it opens with no network.
navigator.serviceWorker?.register('sw.js').catch(() => {});
