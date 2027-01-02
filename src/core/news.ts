import type { KeyValue } from './contract';

export interface Release {
  build: number;
  date: string;
  items: { title: string; text: string }[];
}

export const RELEASES: [Release, ...Release[]] = [
  {
    build: 27010302,
    date: '3 January 2027',
    items: [
      { title: 'Chat rows use their full width', text: 'A chat at rest kept an empty box for its mark on the right. Now its name and text reach the edge, and a mark takes only the room it needs.' },
      { title: 'What uses the processor', text: 'Tap the mark of a chat to see its share of the processor. When it is a lot, the card names the processes and the command each one runs.' },
    ],
  },
  {
    build: 27010301,
    date: '3 January 2027',
    items: [
      { title: 'One mark for what every chat is doing', text: 'Each chat in the list shows one mark: it needs you, failed, asks a question, is done, or works, with three moving dots. Tap the mark to see what it is doing without opening it.' },
      { title: 'The processor share of each chat', text: 'A chat whose commands use a lot of the processor says how much, next to its name.' },
      { title: 'A question stays until you answer it', text: 'Reading a question no longer hides it: its mark turns hollow. If it needs no answer, tap the mark and then No reply needed.' },
      { title: 'Pull request cards fill in sooner', text: 'A chat with many pull request links asks for three at a time instead of two.' },
    ],
  },
  {
    build: 27010204,
    date: '2 January 2027',
    items: [
      { title: 'Limit bars are round at the end', text: 'The faint part of a limit bar, which shows where you will be at the reset, now ends round like the rest of the bar.' },
      { title: 'Deleting files on the Mac is a yes or a no', text: 'The card that asks before files are deleted on your Mac now shows which files and has only Allow and Decline. Before, it asked for a value.' },
      { title: 'A chat that works but needs you says so', text: 'In the lists of chats it has a Needs you tag and still says Working. The notification now starts with what the chat needs.' },
    ],
  },
  {
    build: 27010203,
    date: '2 January 2027',
    items: [
      { title: 'Buttons on Android take a slower press', text: 'A press that lasted a little longer, or where the thumb slid a bit, did nothing. Now it counts, also on Restart now.' },
    ],
  },
  {
    build: 27010202,
    date: '2 January 2027',
    items: [
      { title: 'See which chats have a plan', text: 'A ring in the list of chats shows how far the plan is. Blue is running, amber waits for your answer, green is done.' },
    ],
  },
  {
    build: 27010201,
    date: '2 January 2027',
    items: [
      { title: 'Smoother while chats work', text: 'The screen you are on is drawn again only when something on it changes, so scrolling no longer skips.' },
      { title: 'The same state everywhere', text: 'A chat that works shows the same state and time as on the dashboard.' },
      { title: 'A repeated problem is one card', text: 'The card says how many times it was reported.' },
    ],
  },
  {
    build: 27010112,
    date: '1 January 2027',
    items: [
      { title: 'Not delivered, with Send again', text: 'A message Claude never took in stays in the chat with a button to send it again. Before, it vanished.' },
      { title: 'Quiet for the chat you are reading', text: 'The phone no longer rings for a chat while its link, plan or questions are open over it.' },
      { title: 'A tap on a notification keeps your place', text: 'When that chat is already open, it stays as it is, with what you were typing.' },
    ],
  },
  {
    build: 27010111,
    date: '1 January 2027',
    items: [
      { title: 'A lost connection shows sooner', text: 'The app notices in 12 seconds that the connection is dead and connects again. Before, it could take 45.' },
      { title: 'No second chat by mistake', text: 'When it is not sure that a new chat started, the button takes you back to the list to check.' },
    ],
  },
  {
    build: 27010110,
    date: '1 January 2027',
    items: [
      { title: 'Downloads in the bar at the bottom', text: 'Downloads is next to Chats now, and the bar shows only icons.' },
      { title: 'Search and filters in Downloads', text: 'Search by name, tap a kind such as Images, PDF or HTML to see only those, and sort by newest, largest or name.' },
      { title: 'Every kind of file has its colour', text: 'Pictures, videos, PDFs, pages, sheets and the rest each have their own icon and colour.' },
    ],
  },
  {
    build: 27010109,
    date: '1 January 2027',
    items: [
      { title: 'A tighter Mission Control', text: 'Every limit is one line, so the card is less than half as tall. Under the title you see how many chats need you, work and are done.' },
      { title: 'Chats before the computer', text: 'The chats that need you come first, then the working ones and the plans. The computer and the spending are below them.' },
    ],
  },
  {
    build: 27010108,
    date: '1 January 2027',
    items: [
      { title: 'Calmer colours', text: 'The limit cards are dark again. Only the name of the login has its colour, and in the chats only the name of the project.' },
    ],
  },
  {
    build: 27010107,
    date: '1 January 2027',
    items: [
      { title: 'Limits in one card you swipe', text: 'Mission Control opens with the limits of one login. Swipe sideways, or tap a dot, for the next one. The chats that need you come right under it, and the computer after them.' },
      { title: 'Every login has its colour', text: 'Personal is green, Company is blue and the others are purple, the same as on the web: on the limits, the spending and the chats.' },
      { title: 'Dictation counts the time again', text: 'The clock under Listening stood at 0:00 while you talked.' },
    ],
  },
  {
    build: 27010106,
    date: '1 January 2027',
    items: [
      { title: 'The last state is there at once', text: 'The app opens with your chats and numbers as you last saw them. While it fetches the new ones, the dot at the top sends out a ring, and it turns green when everything is current.' },
      { title: 'How old it is, when it takes longer', text: 'After four seconds the top also says when that state was saved. Only a lost connection turns the screen grey.' },
    ],
  },
  {
    build: 27010105,
    date: '1 January 2027',
    items: [
      { title: 'Send a video to a chat', text: 'Photos is now Photos, videos. A file can be up to 500 MB, when the dashboard is updated too.' },
      { title: 'The chat menu opens every time', text: 'On the iPhone, the menu no longer stays shut after you swipe it away while it is still opening.' },
    ],
  },
  {
    build: 27010104,
    date: '1 January 2027',
    items: [
      { title: 'Closing a menu no longer ends the app', text: 'When the app closed a menu at the same moment as you swiped it away, the whole app could shut down.' },
    ],
  },
  {
    build: 27010103,
    date: '1 January 2027',
    items: [
      { title: 'Chats open where you start reading', text: 'At your last message, so you read a long answer from its start, or at what came since you read it. A chat you left scrolled up opens where you left it.' },
      { title: 'Old background updates fold', text: 'A short update from a background task goes under one line once a newer one follows. Answers to your messages, questions and failures stay in sight.' },
    ],
  },
  {
    build: 27010102,
    date: '1 January 2027',
    items: [
      { title: 'Limits follow your work', text: 'The 5-hour and weekly numbers move while your chats are working, not only every 15 minutes, and your pace is worked out from the moment each number was read.' },
    ],
  },
  {
    build: 27010101,
    date: '1 January 2027',
    items: [
      { title: 'Connects sooner', text: 'The app asks your dashboard for everything at once, so your chats are live a moment earlier when you open it or come back to it. You notice it most on a slow network.' },
    ],
  },
  {
    build: 26123107,
    date: '31 December 2026',
    items: [
      { title: 'Shorter or simpler', text: 'The chat menu can ask for the last answer again, shorter or in simpler words.' },
      { title: 'A chat that got too long', text: 'It says so above the message box, and one tap goes on with a clean context.' },
    ],
  },
  {
    build: 26123106,
    date: '31 December 2026',
    items: [
      { title: 'Errors reach your dashboard', text: 'When something breaks in the app, it tells your own dashboard, so it can be found and fixed. It goes nowhere else.' },
    ],
  },
  {
    build: 26123105,
    date: '31 December 2026',
    items: [
      { title: 'A key from another project', text: 'The card for a key offers the one you gave in another project under the same name.' },
      { title: 'A key for all projects', text: 'Turn on "Use in all my projects" on the card, and no project asks for that key again.' },
    ],
  },
  {
    build: 26123104,
    date: '31 December 2026',
    items: [
      { title: 'Links to pictures', text: 'They also open when your dev folder is a link to another place. A video the dashboard cannot play is no longer a link that fails.' },
    ],
  },
  {
    build: 26123103,
    date: '31 December 2026',
    items: [
      { title: 'Pictures from any dev folder', text: 'A link to a picture or video opens also when its folder is not a project.' },
    ],
  },
  {
    build: 26123102,
    date: '31 December 2026',
    items: [
      { title: 'New chat opens empty', text: 'Pick the account, now at the top, and a project. The chat opens right away and you write your first message there.' },
    ],
  },
  {
    build: 26123101,
    date: '31 December 2026',
    items: [
      { title: 'HTML files open as pages', text: 'Tap an HTML file in a chat or in Downloads and you see the page, not its code. Buttons in it work and links open in the browser.' },
    ],
  },
  {
    build: 26123014,
    date: '30 December 2026',
    items: [
      { title: 'Run a plan to the end', text: 'Open a plan and turn on Run to the end. Claude clears the chat and continues step by step without questions. The chat says so over the message box and has Turn off.' },
      { title: 'Clear and continue, and Edit plan', text: 'Start the next part of a plan with a clean context, or write what should change and Claude updates the plan.' },
      { title: 'Type while a file uploads', text: 'What you write after Send stays in the box for the next message.' },
    ],
  },
  {
    build: 26123013,
    date: '30 December 2026',
    items: [
      { title: 'New chat here, at once', text: 'It opens an empty chat right away, with the same folder, login, model and effort, and closes the old one. No screen to fill in first.' },
    ],
  },
  {
    build: 26123011,
    date: '30 December 2026',
    items: [
      { title: 'Quieter answers', text: 'While Claude works you see only the step it is on. The finished ones wait behind one line at the top of the answer; tap it to see them.' },
      { title: 'No more false alarms', text: 'A step that did not work out is no longer red. Claude usually just tries another way, so it only says "failed" when you open the steps.' },
    ],
  },
  {
    build: 26123010,
    date: '30 December 2026',
    items: [
      { title: 'Swipe a chat to end it', text: 'Swipe a chat to the left and tap Kill. When Claude is still working in it, the button asks once more. The conversation stays in the history on the server.' },
      { title: 'Swipe a plan to archive it', text: 'In Mission Control, swipe a plan to the left and tap Archive. Undo stays on the screen for a moment.' },
      { title: 'Real switches', text: 'Notifications and automatic sending turn on and off with a switch.' },
      { title: 'Your files stay attached', text: 'A built-in command like /compact no longer takes the attached files off your message.' },
    ],
  },
  {
    build: 26123009,
    date: '30 December 2026',
    items: [
      { title: 'The old chart colour is back', text: 'The charts and bars in Mission Control have their usual colour again.' },
    ],
  },
  {
    build: 26123008,
    date: '30 December 2026',
    items: [
      { title: 'Purple charts', text: 'The charts and bars in Mission Control are purple for a while. The next update brings the old colour back.' },
    ],
  },
  {
    build: 26123007,
    date: '30 December 2026',
    items: [
      { title: 'Restart into an update', text: 'A small version with nothing else new. It shows that the app takes an update from your dashboard and restarts into it from Settings, Updates.' },
    ],
  },
  {
    build: 26123006,
    date: '30 December 2026',
    items: [
      { title: 'See your updates', text: 'Settings has a new screen, Updates. It shows your version and the newest one, downloads an update from your dashboard and restarts the app when you want.' },
      { title: 'When the store is needed', text: 'Some versions change the app itself. Then the app says so and opens TestFlight or Google Play for you.' },
    ],
  },
  {
    build: 26123005,
    date: '30 December 2026',
    items: [
      { title: 'Updates from your own dashboard', text: 'After this version, many changes come to the app by themselves when you update your dashboard. You see them the next time you start the app.' },
    ],
  },
  {
    build: 26123004,
    date: '30 December 2026',
    items: [
      { title: 'Mission Control', text: 'The first screen has a new name and more room for your usage. Your plans are one row at the bottom, tap it to see them.' },
      { title: 'When a limit runs out', text: 'Each Claude and Codex login has bars that show how far you get at this pace, and the day and time a limit runs out if it will not last.' },
      { title: 'What you spent', text: 'A chart shows today, 7 days or 14 days in dollars at API prices, for each login. Tap a bar to see that day.' },
      { title: 'Plans in the menu of a chat', text: 'Open the plan of the chat, or ask for a new one with "Make a plan".' },
    ],
  },
  {
    build: 26123003,
    date: '30 December 2026',
    items: [
      { title: 'New chat here', text: 'The menu of a chat can close it and start a new one in the same project with the same login. It asks first when the chat is still busy.' },
      { title: 'The whole conversation', text: 'After a /clear, the messages before it load to the start of the conversation when you scroll up.' },
      { title: 'Pull request links', text: 'A long press on a pull request link shows a card with its state, title and author.' },
      { title: 'Small fixes', text: 'Side chat has one button, at the top of the chat. The time next to a finished turn is no longer cut on Android, and Share closes the picture menu.' },
    ],
  },
  {
    build: 26123002,
    date: '30 December 2026',
    items: [
      { title: 'Sign in again from the phone', text: 'When a Claude or Codex login expires, the chat shows a card. Open the sign-in page, paste the code, and send the unanswered message again. Your server needs the newest Beast Dash for this.' },
      { title: 'Links, files and pictures', text: 'Links have an icon and a short name, and a long press opens, copies or shares them. Several pictures make a grid, and you can copy or share one without opening it.' },
      { title: 'Background work in one row', text: 'While Claude works, one row shows the time and the background tasks. Tap it to see them and stop one.' },
      { title: 'A calmer chat', text: 'The message box is dark grey glass, the title shows the context as a thin line, and a plan has one progress bar.' },
    ],
  },
  {
    build: 26123001,
    date: '30 December 2026',
    items: [
      { title: 'Charts in the chat', text: 'Ask for a chart, progress bars or a diagram and it appears inside the answer. Your server needs Beast Dash 4.26.0 for this.' },
      { title: 'A calmer message box', text: 'The message box floats over the chat. On iPhones with iOS 26 it is dark glass that lets only soft colours through, so typing stays easy to read.' },
      { title: 'Quieter working rows', text: 'The logo and the time show while the work runs, each group of steps has its own icon, and a finished background command is one plain line.' },
    ],
  },
  {
    build: 26122908,
    date: '29 December 2026',
    items: [
      { title: 'Paste pictures and files', text: 'Paste into a chat from the menu of the message box, or with the button behind the clip. Attached pictures show a small preview.' },
      { title: 'Dictation', text: 'A short sound tells you when the microphone is ready, and recording stops by itself when you stop talking. Settings can also turn on sending the message right after dictation.' },
      { title: 'Scroll to bottom', text: 'The button now works while the chat is still scrolling.' },
    ],
  },
  {
    build: 26122907,
    date: '29 December 2026',
    items: [
      { title: 'Downloads', text: 'The folder button at the top opens the Downloads folder of your server. Look at a file there, or save it to your phone.' },
    ],
  },
  {
    build: 26122906,
    date: '29 December 2026',
    items: [
      { title: 'A smooth context ring', text: 'The ring at the top of a chat, which shows how full its context is, is now one clean line instead of a circle of dots.' },
    ],
  },
  {
    build: 26122905,
    date: '29 December 2026',
    items: [
      { title: 'A darker look', text: 'The app now matches the web: a nearly black background, dark grey messages instead of blue ones, and softer borders.' },
    ],
  },
  {
    build: 26122904,
    date: '29 December 2026',
    items: [
      { title: 'Updates on Android', text: 'When Google Play has a newer version, the app tells you as it opens. Open Google Play to get it, choose Later, or skip that version.' },
    ],
  },
  {
    build: 26122903,
    date: '29 December 2026',
    items: [
      { title: 'Messages are never sent twice', text: 'When the connection drops while you send, the message stays marked as not confirmed. Send again is safe: one that did arrive is not taken a second time.' },
      { title: 'Permission and plan cards', text: 'They show the whole request, and Allow works only once all of it is there. You can also allow something for the whole chat.' },
      { title: 'Find in chat', text: 'Search the open conversation from the menu of the chat and step through the matches.' },
      { title: 'Compact and Clear', text: 'The top of a chat shows how full its context is. Compact or clear it from the menu.' },
      { title: 'Only the answer stays', text: 'Once Claude is done, the steps and short texts fold into one line above the answer. Tap it to see them.' },
    ],
  },
  {
    build: 26122902,
    date: '29 December 2026',
    items: [
      { title: 'Work in the background', text: 'An open chat now shows when commands or agents still run after the answer, how many and for how long. Tap it to see what they are.' },
      { title: 'Notification while the app starts', text: 'On iPhone a notification tapped just as the app was starting could leave you on the chat list. Now its chat opens.' },
    ],
  },
  {
    build: 26122901,
    date: '29 December 2026',
    items: [
      { title: 'Keyboard on iPhone', text: 'The chat dropped for a moment when the keyboard opened, and the message box could stop in the wrong place. Now they move together.' },
    ],
  },
  {
    build: 26122808,
    date: '28 December 2026',
    items: [
      { title: 'Empty box after Send', text: 'On Android the last word could stay in the message box after Send and go out again with the next message. That is fixed.' },
    ],
  },
  {
    build: 26122807,
    date: '28 December 2026',
    items: [
      { title: 'Model and effort', text: 'The top of a chat shows which model and effort it runs on. Change both in the menu of the chat.' },
      { title: 'Kill session', text: 'The menu of a chat can end it. The conversation stays in the history on the server.' },
    ],
  },
  {
    build: 26122806,
    date: '28 December 2026',
    items: [
      { title: 'Passwords and keys', text: 'When a chat needs one, type it on the card in the app. You no longer have to open the browser.' },
      { title: 'Cards in a chat', text: 'They have the same thin line on top as in the dashboard.' },
    ],
  },
  {
    build: 26122805,
    date: '28 December 2026',
    items: [
      { title: "What's new", text: 'After an update the app says so and lists what changed. The list is always in Settings.' },
      { title: 'Report an answer', text: 'The menu of a chat has "Report last answer" for an answer that is offensive or harmful.' },
      { title: 'Privacy policy', text: 'Settings has a link to it.' },
    ],
  },
  {
    build: 26122803,
    date: '28 December 2026',
    items: [
      { title: 'Connect with a QR code', text: 'Tap "Scan QR code" and point the phone at the code in the dashboard.' },
      { title: 'Questions of a plan', text: 'Open them from the chat of the plan, answer them all and send them in one message.' },
      { title: 'New app icon', text: 'Beast has its eyes on your home screen.' },
      { title: 'Fixes', text: 'The app works on Android 8 again, and Disconnect also removes the phone from the server.' },
    ],
  },
  {
    build: 26122706,
    date: '27 December 2026',
    items: [
      { title: 'Overview', text: 'The first screen shows your machine, limits, chats and plans.' },
      { title: 'Side chat', text: 'Ask something on the side without disturbing the chat you are in.' },
      { title: 'Pictures, videos and files', text: 'Pictures open full screen, videos play in the app, and a file path opens the file.' },
      { title: 'Fixes', text: 'Very long messages no longer freeze the app, and a tap on a notification opens the right chat.' },
    ],
  },
];

export const BUILD = RELEASES[0].build;

const SEEN_KEY = 'news.seen';

export function createNews(kv: KeyValue) {
  const listeners = new Set<() => void>();
  const read = () => {
    if (kv.get(SEEN_KEY) === String(BUILD)) return;
    kv.set(SEEN_KEY, String(BUILD));
    for (const listener of listeners) listener();
  };
  return {
    unread: () => Number(kv.get(SEEN_KEY)) < BUILD,
    read,
    firstRun() {
      if (kv.get(SEEN_KEY) === null) read();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type News = ReturnType<typeof createNews>;
