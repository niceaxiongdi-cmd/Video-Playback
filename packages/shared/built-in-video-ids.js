const builtInVideoIds = Object.freeze({
  springBeyond: 'spring-beyond',
});

// Older browser libraries can still contain entries for these removed samples.
const retiredSampleVideoIds = Object.freeze([
  'summer-promise', 'sakura-campus', 'star-sea', 'wind-and-girl', 'night-station', 'shrine-days',
  'polar-night', 'tokyo-midnight', 'blue-tide', 'forest-walk', 'alpine-line', 'coffee-morning',
  'big-buck-bunny', 'observing-stars', 'sintel',
]);

module.exports = { builtInVideoIds, retiredSampleVideoIds };
