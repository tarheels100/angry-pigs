# Developer Notes

Todo list and other notes to map out work still needed to be done.  

> [!IMPORTANT]
> Edited and owned by the developer, but agent is allowed to check "Agent" boxes when they believe the line has been implemented or resolved.  If a line is thought to be resolved, the agent should check the associated box and add a footnote reference to the checkbox (e.g., `☑[^1]`) and a footnote text below in the containing subsection to note which commit the change was added in and where the change is implemented and/or documented (e.g., referencing a specific milestone and the file it's in or referencing line(s) of code in a specific file where change is implemented).  Agent edits other than those specifically stated as allowed in this document are prohibited.

<!-- Template:
| Developer | Agent | Description |
| :---: | :---: | --- |
| ☐ | ☐ |  |
-->

☐ open  ☑ closed

## Audio

| Developer | Agent | Description |
| :---: | :---: | --- |
| ☑ | ☑[^audio-1] | Current **music systems** looks to use only vanilla Web Audio without any helper library.  The result is very poor music composition.  The agent should try using Tone.js + Tonal libraries together to form a more competent music system. |
| ☐ | ☑[^audio-2] | Music sounds great right after reloading the page and enabling music.  However, after a level transition, the timing of the notes seems completely thrown off and they sound out of time with each other.  It seems like only a full reload of the page fixes it. |
| ☐ | ☑[^audio-3] | When transitioning between levels, the music should fade out and then back in with the next track. |
| ☐ | ☑[^audio-4] | If music is enabled in options and the page is reloaded, the option remains, but music does not play.  The option has to be turned off then back on to get music. |

[^audio-2]: Fixed in commit `49da6c0`: `src/audio/tronEngine.ts` now binds the shared native
    AudioContext to Tone only once. A level transition no longer leaves the old Tone transport
    running beside the new one, so only one scheduler advances the arrangement. Regression coverage
    is in `tests/browser/game.browser.mjs` ("a level transition keeps one aligned scheduler and
    fades between tracks").
[^audio-3]: Fixed in commit `49da6c0`: `src/audio/tronEngine.ts` keeps the old recipe scheduling
    while its master gain fades out, stops that transport, and then fades the next recipe back in.
    The transition behaviour is covered by `tests/browser/game.browser.mjs`.
[^audio-4]: Fixed in commit `49da6c0`: `src/main.ts` retries persisted music after the first key,
    pointer, or title-screen resume gesture; `src/audio/tronEngine.ts` resumes a suspended shared
    context before starting. Regression coverage is in `tests/browser/game.browser.mjs`
    ("persisted music starts after the first gesture on a reload").

[^audio-1]: Implemented in commit `426190b` (milestone M22, docs/adr.md D40) and rebuilt in M25
    (docs/adr.md D45). Pitch grammar and arrangement are **recipes** in `src/audio/tronStages.ts`
    (Tonal scales, two chord progressions, bass-pattern and arp-shape pools, a graph of sections);
    the performance is `src/audio/tronEngine.ts` (Tone.js: kick, clap, hats, filtered bass plus sub,
    polyphonic arp through a lowpass/chorus/echo, pads, a lead motif, pings, noise risers, crashes,
    a sidechain duck, and its own output bus with compressor and limiter). Wired in `src/main.ts`
    (a recipe per stage, HUD `recipe · section`, `m` toggle, intensity from the round's phase, an
    impact stinger). Tests: `tests/audio.test.ts` (every shipped recipe validates, a bad one names
    the field, silence without a gesture) and `tests/browser/game.browser.mjs` (the music bus makes
    signal, the section walk advances, intensity follows a shot, the recipe follows the stage, `m`
    stops it). Music still defaults to off (docs/adr.md D32).

## Visuals

| Developer | Agent | Description |
| :---: | :---: | --- |
| ☐ | ☐ | **Object destruction animation.**  When an physical object in the level is destroyed (birds/pigs are exempted), it should appear to crumble/shatter into many tiny pieces that initially collectively retain the shape of the object before destruction.  The pieces should then fall/move under the force of gravity and should respond physically to impacts with the pig and level floor (other level objects should probably be excluded from physics interactions since this will greatly complicate the simulation and would cause issues once the pieces fade out (object laying on pieces would shift/fall, etc).  For example, if a pig impacts a piece of glass such that it breaks/gets destroyed, the glass should crack into about a dozen pieces (collectively forming the pre-destruction shape of the glass object) and then fall due to gravity and get pushed/sprayed outward due to the continued motion of the pig through the crushed glass particles.  After things settle, the particles can fade out to prevent build up of too many physics objects. |
