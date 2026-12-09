import sprite from './icons.svg?raw';

document.body.prepend(new DOMParser().parseFromString(sprite, 'image/svg+xml').documentElement);
