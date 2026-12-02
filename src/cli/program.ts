import { Command, Help, Option } from 'commander';
import { registerBookmarksCommand } from '../commands/bookmarks.js';
import { registerCheckCommand } from '../commands/check.js';
import { registerDeleteCommand } from '../commands/delete.js';
import { registerFollowCommands } from '../commands/follow.js';
import { registerHelpCommand } from '../commands/help.js';
import { registerHomeCommand } from '../commands/home.js';
import { registerListsCommand } from '../commands/lists.js';
import { registerNewsCommand } from '../commands/news.js';
import { registerPostCommands } from '../commands/post.js';
import { registerQueryIdsCommand } from '../commands/query-ids.js';
import { registerReadCommands } from '../commands/read.js';
import { registerSearchCommands } from '../commands/search.js';
import { registerUnbookmarkCommand } from '../commands/unbookmark.js';
import { registerUserTweetsCommand } from '../commands/user-tweets.js';
import { registerUserCommands } from '../commands/users.js';
import { getCliVersion } from '../lib/version.js';
import { backendCommandError, parseBackendArg } from './backend.js';
import { type CliContext, collectCookieSource } from './shared.js';

export const KNOWN_COMMANDS = new Set([
  'tweet',
  'reply',
  'query-ids',
  'read',
  'replies',
  'thread',
  'search',
  'mentions',
  'bookmarks',
  'unbookmark',
  'delete',
  'follow',
  'unfollow',
  'following',
  'followers',
  'likes',
  'lists',
  'list-timeline',
  'home',
  'user-tweets',
  'news',
  'trending',
  'help',
  'whoami',
  'check',
]);

/** Command groups of `bird --help`, in the order shown. A command without a group is a defect (see createProgram). */
const COMMAND_GROUPS: ReadonlyArray<{ heading: string; commands: readonly string[] }> = [
  {
    heading: 'Read posts (work without login, via FxTwitter):',
    commands: ['read', 'thread', 'replies', 'user-tweets'],
  },
  {
    heading: 'Read with login (X cookies):',
    commands: [
      'search',
      'mentions',
      'home',
      'bookmarks',
      'likes',
      'list-timeline',
      'lists',
      'following',
      'followers',
      'about',
      'news',
    ],
  },
  {
    heading: 'Write with login (changes your X account; see Risk):',
    commands: ['tweet', 'reply', 'follow', 'unfollow', 'unbookmark', 'delete'],
  },
  { heading: 'Setup:', commands: ['check', 'whoami', 'query-ids', 'help'] },
];

const COMMAND_GROUP_ORDER = COMMAND_GROUPS.map((group) => group.heading);

export function createProgram(ctx: CliContext): Command {
  const program: Command = new Command();

  program.configureHelp({
    showGlobalOptions: true,
    // Command groups in COMMAND_GROUPS order, not in order of registration; option groups keep their order.
    groupItems<T extends Command | Option>(
      this: Help,
      unsortedItems: T[],
      visibleItems: T[],
      getGroup: (item: T) => string,
    ): Map<string, T[]> {
      const groups = Help.prototype.groupItems.call<Help, [T[], T[], (item: T) => string], Map<string, T[]>>(
        this,
        unsortedItems,
        visibleItems,
        getGroup,
      );
      const rank = (heading: string) => COMMAND_GROUP_ORDER.indexOf(heading);
      return new Map([...groups].sort(([a], [b]) => rank(a) - rank(b)));
    },
    styleTitle: (t) => ctx.colors.section(t),
    styleUsage: (t) => ctx.colors.description(t),
    styleCommandText: (t) => ctx.colors.command(t),
    styleCommandDescription: (t) => ctx.colors.muted(t),
    styleOptionTerm: (t) => ctx.colors.option(t),
    styleOptionText: (t) => ctx.colors.option(t),
    styleOptionDescription: (t) => ctx.colors.muted(t),
    styleArgumentTerm: (t) => ctx.colors.argument(t),
    styleArgumentText: (t) => ctx.colors.argument(t),
    styleArgumentDescription: (t) => ctx.colors.muted(t),
    styleSubcommandTerm: (t) => ctx.colors.command(t),
    styleSubcommandText: (t) => ctx.colors.command(t),
    styleSubcommandDescription: (t) => ctx.colors.muted(t),
    styleDescriptionText: (t) => ctx.colors.muted(t),
  });

  const collect = (value: string, previous: string[] = []): string[] => {
    previous.push(value);
    return previous;
  };

  program.addHelpText(
    'beforeAll',
    () =>
      `${ctx.colors.banner('bird')} ${ctx.colors.muted(getCliVersion())} ${ctx.colors.subtitle('— X (Twitter) CLI')}`,
  );

  program
    .name('bird')
    .description(
      [
        'Read X (Twitter) from the command line: posts, threads, replies, profiles, search, bookmarks, lists.',
        'With your X login it can also post, reply, follow and delete.',
        'This help says "post" for a tweet; command names (tweet, user-tweets) and JSON fields (tweets) keep "tweet".',
      ].join('\n'),
    )
    .version(getCliVersion());

  const section = (title: string, lines: string[]): string =>
    `${ctx.colors.section(title)}\n${lines.map((text) => ctx.colors.muted(`  ${text}`)).join('\n')}`;
  const formatExample = (command: string, description: string): string =>
    `${ctx.colors.command(`  ${command}`)}\n${ctx.colors.muted(`    ${description}`)}`;

  // Only for `bird --help`; a command's own --help points here instead of repeating it.
  program.addHelpText('after', () =>
    [
      '',
      section('Start', [
        'No login: bird --backend fxtwitter <read|thread|replies|user-tweets> ... (public posts only).',
        'With login: bird check, then bird whoami, then any command.',
        "One command's inputs, defaults, paging and examples: bird <command> --help (or bird help <command>).",
      ]),
      section('Inputs', [
        '<post>    post ID, post URL (x.com, twitter.com, mobile., vxtwitter.com, fxtwitter.com, fixupx.com) or',
        '          t.co link (bird requests it once to find the post). delete takes only IDs and x.com/twitter.com URLs.',
        '<handle>  @handle or handle. following/followers --user also take a user ID or x.com profile URL.',
        'Shorthand: bird <post> [options] runs bird read <post> [options].',
      ]),
      section('Output', [
        'stdout holds only the result. Progress, warnings, errors and "more results" hints go to stderr.',
        'default      text for people. --plain: stable text without emoji or color.',
        '--json       JSON. Post lists: an array of posts; when paging (--all, --cursor, --max-pages; user-tweets',
        '             also -n over 20) an object { tweets: [...], nextCursor } (nextCursor null at the end).',
        '             following, followers, search --type people: users, as [...] or { users, nextCursor }.',
        '             On every read command, delete and query-ids; not on tweet, reply, follow, unfollow,',
        '             unbookmark, whoami, check.',
        '--json-full  --json plus the raw API object of each post in _raw (post commands and news).',
        '--markdown   Markdown; --obsidian adds YAML frontmatter. On read, thread, replies, user-tweets, search,',
        '             mentions, home, bookmarks, likes, list-timeline.',
      ]),
      section('Paging (flags differ per command; its --help names them and the default -n)', [
        '-n N          return at most N results.',
        'More results: stderr says Use --cursor "<c>"; paged JSON carries it as nextCursor.',
        '--cursor <c>  continue: rerun the same command and flags (same backend) with it. Skips none, but when -n',
        '              stopped inside a page it reads that page again, repeating up to about 20 posts: dedupe by id.',
        '--all         read every page (ignores -n), up to --max-pages N when given.',
      ]),
      section('Login (X cookies auth_token and ct0)', [
        'Every command outside "Read posts" needs them; bird takes the first it finds:',
        '  1. --auth-token and --ct0',
        '  2. env AUTH_TOKEN and CT0 (or TWITTER_AUTH_TOKEN and TWITTER_CT0)',
        '  3. a browser logged in to x.com: Safari, Chrome, then Firefox. Choose and order with --cookie-source;',
        '     pick a profile with --chrome-profile, --chrome-profile-dir or --firefox-profile.',
        '"Missing required credentials": run bird check. It shows what was found and where, and exits 1 when',
        'cookies are missing. Then log in to x.com in a browser, or set AUTH_TOKEN and CT0.',
        'bird whoami prints the account the cookies belong to.',
      ]),
      section('Risk', [
        "With cookies, bird calls X's undocumented web API as your account; X can change it and break bird.",
        'X blocks automated writing quickly: tweet, reply, follow, unfollow, unbookmark and delete can get your',
        'account blocked. Use bird to read. The FxTwitter backend involves no X account.',
      ]),
      section('Backends (--backend <auto|cookies|fxtwitter> or config key backend; the flag wins; default auto)', [
        'auto       cookies when auth_token and ct0 are found; otherwise FxTwitter for read, thread, replies and',
        '           user-tweets, with one info line on stderr (cookie read errors, such as permission denied, show',
        '           as warnings). Other commands then fail for missing credentials.',
        'cookies    X web GraphQL with your cookies: every command, run as your logged-in X account.',
        'fxtwitter  public FxTwitter API (api.fxtwitter.com): no login, reads no cookies, sends nothing to x.com',
        '           GraphQL, so no risk to your X account. Public posts only (no protected accounts).',
        '           Serves read (and bird <post>), thread, replies, user-tweets; any other command exits 2',
        '           before any request.',
        'A failure on one backend is never retried on the other.',
        'On FxTwitter:',
        '  user-tweets: no --since/--until (they need X search); about 20 posts per page; a repost shows the',
        '    original post and author.',
        '  thread, replies: replies ranked by likes. FxTwitter cuts large conversations short: when a read ends',
        "    with fewer direct replies than X's reply count (approximate: it also counts replies FxTwitter hides),",
        '    stderr says the conversation may be incomplete; a read resumed with --cursor that ends says',
        '    completeness is unchecked.',
        "  thread opened at a reply: bird first reads that reply's conversation to find the root (one extra request).",
        '  text: t.co links are expanded on both backends; FxTwitter also drops the t.co link of attached media.',
        '  conversationId: missing for a reply read with read or user-tweets.',
        '  --json-full: _raw holds the FxTwitter post object, whose shape differs from the GraphQL result.',
        '  --cursor: a cursor from one backend does not work on the other.',
      ]),
      section('Exit codes', [
        '0  success, also when nothing was found',
        '1  failure: request or API error, missing credentials, post or user not found, an invalid value in most',
        '   commands, and parse errors (unknown command or option, missing argument, conflicting formats)',
        '2  rejected before any request: a command or flag FxTwitter cannot serve, an invalid config backend, bad',
        '   input to delete, user-tweets, list-timeline or mentions --user, and bird help <unknown command>',
        'Errors are printed on stderr. 1 can also mean a usage error: read the message.',
      ]),
      section('Config and env', [
        'Config files (JSON5): ~/.config/bird/config.json5, then ./.birdrc.json5 (its keys win).',
        'Keys: backend, cookieSource, chromeProfile, chromeProfileDir, firefoxProfile, cookieTimeoutMs, timeoutMs,',
        'quoteDepth. Flags win over config; config wins over BIRD_* env.',
        'Env: AUTH_TOKEN, CT0, BIRD_TIMEOUT_MS, BIRD_COOKIE_TIMEOUT_MS, BIRD_QUOTE_DEPTH, NO_COLOR.',
      ]),
      `${ctx.colors.section('Examples')}\n${[
        formatExample(
          'bird --backend fxtwitter thread https://x.com/samuelxzhang/status/2126342689159344501 --all --json',
          'A post and all its replies as JSON, without login',
        ),
        formatExample(
          'bird user-tweets @steipete -n 50 --json',
          'The 50 newest posts of @steipete; for the next 50 add --cursor "<nextCursor>"',
        ),
        formatExample('bird search "bird cli since:2026-11-25" -n 50 --json', 'Search with X search operators (login)'),
        formatExample('bird bookmarks --all --markdown > bookmarks.md', 'Export every bookmark as Markdown (login)'),
        formatExample(
          'bird delete --timeline -n 200 --before 2024-01-01',
          'Dry run over your newest 200 timeline entries only (older ones: --cursor, see bird delete --help); --yes deletes for good',
        ),
      ].join('\n')}`,
    ].join('\n\n'),
  );

  // A command's own --help ends with a pointer to the shared sections above.
  program.addHelpText('afterAll', ({ command }) =>
    command === program
      ? ''
      : `\n${ctx.colors.muted('Inputs, output formats, paging, login, backends, risk and exit codes: bird --help')}`,
  );

  program
    .optionsGroup('Backend and login:')
    .addOption(
      new Option(
        '--backend <name>',
        'auto, cookies (X login) or fxtwitter (no login; read, thread, replies, user-tweets only). See "Backends" in bird --help',
      )
        .argParser(parseBackendArg)
        .default(ctx.config.backend, 'auto, or the config key backend'),
    )
    .option('--auth-token <token>', 'X auth_token cookie (or env AUTH_TOKEN)')
    .option('--ct0 <token>', 'X ct0 cookie (or env CT0)')
    .option(
      '--cookie-source <source>',
      'Browser to read x.com cookies from: safari, chrome or firefox (repeatable; order = try order)',
      collectCookieSource,
    )
    .option('--chrome-profile <name>', 'Chrome profile name for cookie extraction', ctx.config.chromeProfile)
    .option(
      '--chrome-profile-dir <path>',
      'Chrome/Chromium profile directory or cookie DB path for cookie extraction',
      ctx.config.chromeProfileDir,
    )
    .option('--firefox-profile <name>', 'Firefox profile name for cookie extraction', ctx.config.firefoxProfile)
    .option('--cookie-timeout <ms>', 'Cookie extraction timeout in milliseconds (keychain/OS helpers)')
    .optionsGroup('Output:')
    .option('--plain', 'Plain text output (stable, no emoji, no color)')
    .option('--no-emoji', 'Disable emoji output')
    .option('--no-color', 'Disable ANSI colors (or set NO_COLOR)')
    .option('--quote-depth <depth>', 'How many levels of quoted posts to include (default: 1; 0 disables)')
    .optionsGroup('Requests:')
    .option('--timeout <ms>', 'Request timeout in milliseconds')
    .optionsGroup('Media (tweet and reply only):')
    .option(
      '--media <path>',
      'Attach a file: jpg, jpeg, png, webp, gif, mp4, mov (repeatable; up to 4 images or 1 video)',
      collect,
    )
    .option('--alt <text>', 'Alt text for the --media at the same position (repeatable)', collect);

  program.hook('preAction', (_thisCommand, actionCommand) => {
    ctx.applyOutputFromCommand(actionCommand);
    // Before the action, so a command FxTwitter cannot serve fails before any request.
    const backendError = backendCommandError(actionCommand.name(), program.opts());
    if (backendError) {
      console.error(`${ctx.p('err')}${backendError}`);
      process.exit(2);
    }
  });

  // Registration order is the order within each help group.
  registerReadCommands(program, ctx);
  registerUserTweetsCommand(program, ctx);
  registerSearchCommands(program, ctx);
  registerHomeCommand(program, ctx);
  registerBookmarksCommand(program, ctx);
  registerListsCommand(program, ctx);
  registerUserCommands(program, ctx);
  registerNewsCommand(program, ctx);
  registerPostCommands(program, ctx);
  registerFollowCommands(program, ctx);
  registerUnbookmarkCommand(program, ctx);
  registerDeleteCommand(program, ctx);
  registerCheckCommand(program, ctx);
  registerQueryIdsCommand(program, ctx);
  registerHelpCommand(program, ctx);

  for (const command of program.commands) {
    const group = COMMAND_GROUPS.find((entry) => entry.commands.includes(command.name()));
    if (!group) {
      throw new Error(`Defect: command "${command.name()}" has no group in COMMAND_GROUPS (bird --help).`);
    }
    command.helpGroup(group.heading);
  }

  return program;
}
