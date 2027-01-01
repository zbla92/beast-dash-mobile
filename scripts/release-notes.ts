import { RELEASES } from '../src/core/news.ts';

const release = RELEASES.find(r => r.build === Number(process.argv[2]));
if (!release) {
  console.error(`No entry for build ${process.argv[2]} in src/core/news.ts`);
  process.exit(1);
}
const intro = process.argv[3] === 'js'
  ? `The JavaScript of build ${release.build} for apps that are already installed. A dashboard hands it to its paired phones.`
  : 'Version 0.3.0, on TestFlight: https://testflight.apple.com/join/wHmVn8dr';
console.log(`${intro}

${release.items.map(item => `- **${item.title}.** ${item.text}`).join('\n')}`);
