# Does the tester work?

Found 21 of 21 injected bugs. 3 of 3 runs without a bug came out healthy. 22.9 min.

Each bug was switched on alone in a separate copy of the product. The tester ran blind.

| Level | Area | Injected bug | Found | What the tester said | Run |
|---|---|---|---|---|---|
| 1 | Responsive UI | confirm-below-fold: On a phone, the Got it button of an urgent order falls below the screen | yes | The confirm button is on the screen without scrolling, large enough for gloves: on a 390×844 screen it spans 888 to 972 (still so after 2 s) ‖ on a 320×568 screen it spans 612 to 696 (still so after 2 s) | 74 s |
| 1 | Functional UI | join-twice: Join stays enabled while joining and each tap is a new join | yes | One person who joins appears once: 3 of them | 84 s |
| 1 | Functional UI | sent-while-offline: A message typed without signal shows as sent, and is lost | yes | A message that has not gone out is shown as not sent: You to Everyone 22:31 Stairwell B is blocked deafud Sent (still so after 3 s) | 133 s |
| 1 | End-to-end workflow | request-without-place: A drone request reaches the pilot without the place it is about | yes | The request tells the pilot exactly where: no place in “Priya Nair asks the drone team · Waiting for an answer Is anyone behind building C askwry Accept Mark done Can’t do it” (still so after 4 s) | 86 s |
| 2 | Map and geospatial | rounded-positions: People are drawn at coordinates rounded to 3 decimals, up to 75 m off | yes | People are on the map where they really are: Priya drawn 58 m from where they are (still so after 9 s) ‖ Dev drawn 27 m from where they are (still so after 7 s) ‖ Meera drawn 28 m from where they are (stil | 146 s |
| 2 | Map and geospatial | camera-direction-mirrored: The drone view cone treats compass heading as a maths angle | yes | The map shows which way each drone is looking: Kite dro3eq faces 315°, drawn at 135° (still so after 5 s) ‖ Owl dro3eq faces 39°, drawn at 51° (still so after 5 s) | 97 s |
| 2 | Video and media | frozen-video-live: A frozen picture keeps its Live label | yes | A picture that stopped is no longer called live within eight seconds: label “Video · Heron fro2jd Live”, picture still (still so after 10 s) | 87 s |
| 2 | Video and media | video-label-only: Switching drones changes the title but keeps the previous video | yes | After switching drones the video is that of the new one: the picture under “Owl dro4vb” matches Kite dro4vb (difference drone-39: 23.0, drone-40: 68.8) (still so after 10 s) | 109 s |
| 2 | Telemetry | telemetry-crossed: After switching drones, battery still comes from the first drone opened | yes | After switching drones the battery is that of the new one: Owl dro4m3 shows 91%, the simulator says 47% (still so after 4 s) | 109 s |
| 2 | Telemetry | old-telemetry-live: Age is measured from when the screen refreshed, so silent drones look live | yes | A drone that went quiet stops being called live within seven seconds: Position Live Latitude 18.870156° Longitude 73.765484° Height above take-off 0 m Altitude above sea 560 m GPS satellites 18 Speed 0 m/s Climb 0 m/s Distance fro | 115 s |
| 2 | Telemetry | late-packets-win: Packets that arrive out of order overwrite newer ones; drones jump back | yes | Late, jumbled reports never move a drone backwards: over 155 m of flight the largest step back was 5 m | 87 s |
| 2 | API and data | known-fields-only: Telemetry fields the product has not seen before are silently dropped | yes | Data a drone sends that the product has never seen is still shown: gas reading missing, winch missing (still so after 5 s) | 92 s |
| 3 | Network and recovery | retry-duplicates: A message retried after a lost reply is recorded twice | yes | After a lost reply the message is there once: 3 of them (still so after 8 s) | 150 s |
| 3 | Network and recovery | reconnect-gap: What happened while a person was offline never reaches them | yes | What was said during the gap is there afterwards: 0 of them (still so after 6 s) | 113 s |
| 3 | Security and permissions | private-to-all: Private messages are sent to every device and only hidden on screen | yes | A private message is not even sent to other people’s devices: the volunteer’s phone received: 42/incident,["event",{"type":"message.sent","actor":"p-0fa41349223f","data":{"id":"m-9f048059-9fe4-4673-9357-fe31c43140b6","to": | 66 s |
| 3 | Security and permissions | live-after-end: People already inside keep live access after the incident ends | yes | When the owner ends it, everyone is out within seconds and sees that it ended: Priya Nair sees “Warehouse end7yt Active 11s · 3 people Connection Live More Hydrant end7yt AR Asha Rao Del” (still so after 5 s) ‖ Dev Shah sees “Warehouse end | 91 s |
| 3 | Real-time and multi-user | old-boundary-stays: When a no-go area changes, others keep seeing the old one as well | yes | When an area changes, everyone sees only the new one: 2 areas called “Gas side bou97u” on Priya’s map (still so after 4 s) | 89 s |
| 3 | Real-time and multi-user | left-looks-present: Someone who left is still listed as present | yes | Someone who left is shown as left and not as present: still listed as here, not listed as left (still so after 4 s) | 88 s |
| 3 | Real-time and multi-user | slow-fanout: Updates to other people are batched every 8 seconds | yes | With nine people in, a message reaches all of them within two seconds: slowest 8.0 s | 169 s |
| 3 | Audit and history | record-wrong-author: The closed record credits confirmations to the message sender | yes | The record says who did what, exactly as it happened: “Priya Nair confirmed it” is there 0 times; “Dev Shah confirmed it” is there 0 times | 114 s |
| 3 | Accessibility | state-by-colour-only: Freshness is shown by a coloured dot with no words | yes | Every person’s row says in words how fresh it is: “AR Asha Rao (you) Drone team · Owner In the middle of the incident” says nothing about freshness | 220 s |
| | | none | healthy | 226 checks held | 108 s |
| | | none | healthy | 226 checks held | 76 s |
| | | none | healthy | 226 checks held | 64 s |

After this run the app was changed to resend sooner after a dropped connection. The full healthy run passed on the changed version (226 checks); the table above is from just before it. Five bugs close to that change were then repeated and found again. One of them, the private message sent to every device, was missed on the first repeat, when the laptop was overloaded and browser timeouts kept it from being confirmed.

## Faults the tester had not seen

The 21 bugs above were written by the same agent as the tester, so finding them proves little. These 30 were written as patches, and each batch of ten was run before the tester was changed for it.

| | First try | Repeated after checks were added |
|---|---|---|
| Batch 1 | 3 of 10 | 9 of 10 |
| Batch 2 | 4 of 10 | 8 of 10 |
| Batch 3 | 5 of 10 (3 by the answer key, 2 more counted by hand) | 8 of 10 |

The first try is the honest figure for a fault nobody prepared for: about four in ten.

| Batch | Fault | Found in the repeat | What the tester said, or why not |
|---|---|---|---|
| 1 | Data is called stale after 45 s instead of 10 s | yes | After more than ten silent seconds it is called stale, with its age |
| 1 | A message waiting for signal is lost when the page reloads | yes | A waiting message survives closing the app and still goes out, once |
| 1 | The map labels drones with height above sea instead of above ground | yes | The height written on the map is the height above the ground |
| 1 | The server lets anyone end the incident; only the button is hidden | **no** | the tester saw it, then crashed on its own next check, so the run counted as unfinished. Found after the tester was fixed |
| 1 | Someone who left still gets everything sent to their device | yes | The old key of someone who left opens nothing |
| 1 | A photo is placed at the middle of the incident, not where it was taken | yes | A photo leads to the place where it was taken |
| 1 | The sender is told people confirmed when they only received | yes | The sender can see exactly who has not confirmed |
| 1 | Marks made before someone joined do not reach them | yes | Someone who arrives late can read what matters in one place, without asking anyone |
| 1 | Secondary text is too faint to read | yes | People using a screen reader or weak eyesight can use it (WCAG A and AA) |
| 1 | Times are shown in UTC, not in local time | yes | The record gives the right time, by the clock on the wall |
| 2 | Nobody is warned when a flying drone is about to run out of battery | yes | Before a drone runs out of battery, people are told that its view will end |
| 2 | The last position of someone who lost connection keeps saying Live for ten seconds more | yes | When the drone link is down, drones are called disconnected |
| 2 | When two orders come at once, only the first one is shown | **no** | the order flashed up for a moment and the tester took that as shown. Found after the tester was fixed |
| 2 | Speed is shown in km/h but labelled m/s | yes | The speed shown is how fast the drone really moves, in the unit it says |
| 2 | The review calls every record intact, also one that was altered | **no** | nobody alters a file during a run; a unit test covers it |
| 2 | A no-go area arrives as an ordinary place for the others | yes | When someone walks into a no-go area, the commander and they themselves are told |
| 2 | After a dead spot the app waits half a minute before it connects again | yes | What others say arrives |
| 2 | Opening a photo shows the newest one instead | yes | Opening a photo shows that photo, not another |
| 2 | The record credits a handover to the wrong side | yes | The record says who did what, exactly as it happened |
| 2 | A long name pushes the People list off a small screen | yes | Everything fits the screen and can be tapped |
| 3 | The link still lets people in after the incident has ended | **no** | the change has no effect, a second check in the server still refuses |
| 3 | The person who asked the drone team never sees that the request was accepted | yes | The person who asked sees that it was accepted |
| 3 | When a mark is moved, it stays at the old place for everyone | yes | When an area changes, everyone sees only the new one |
| 3 | The time slider in the review always shows the end | yes | The review shows what was known at any moment, and nothing that came later |
| 3 | The height in the drone panel is the height it had when the page opened | yes | Height and status are those of the drone right now |
| 3 | A message to a group silently leaves out one of its members | yes | A message to a group reaches every one of its members |
| 3 | Nobody is told when a responder stops moving | **no** | the warning comes after ten minutes, a run takes one |
| 3 | When a phone loses its position, the last one is repeated as if it were new | yes | When a phone no longer knows where it is, its last position is shown as old |
| 3 | The downloaded record lacks its last events | yes | In the end everyone has every message meant for them, once, and no other |
| 3 | Coordinates are written with three decimals, which can be 50 m off | yes | The request tells the pilot exactly where |
