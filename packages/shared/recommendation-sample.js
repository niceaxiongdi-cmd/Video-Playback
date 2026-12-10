const recommendationLimit = 30;

function randomSample(items, count) {
  const sample = [...items];
  const size = Math.min(count, sample.length);
  for (let index = 0; index < size; index++) {
    const choice = index + Math.floor(Math.random() * (sample.length - index));
    [sample[index], sample[choice]] = [sample[choice], sample[index]];
  }
  return sample.slice(0, size);
}

module.exports = { recommendationLimit, randomSample };
