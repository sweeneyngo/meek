---- MODULE Page ----
EXTENDS Naturals
CONSTANTS Songs
None == "none"
VARIABLES selected, latest, inflight, shown, shownVer, ver, checkFor, ps, src, playerSong
vars == <<selected, latest, inflight, shown, shownVer, ver, checkFor, ps, src, playerSong>>

Init ==
  /\ selected = None /\ latest = 0 /\ inflight = {} /\ shown = None /\ shownVer = 0
  /\ ver = [s \in Songs |-> 0] /\ checkFor = None /\ ps = "paused" /\ src = "original" /\ playerSong = None

Show(s, v) == shown' = s /\ shownVer' = v /\ playerSong' = s /\ ps' = "paused"

YouPickASong ==
  \E s \in Songs : s /= selected
    /\ selected' = s /\ latest' = latest + 1 /\ inflight' = inflight \cup {<<s, ver[s], latest + 1>>}
    /\ shown' = None /\ shownVer' = 0 /\ playerSong' = None /\ ps' = "paused"
    /\ UNCHANGED <<ver, checkFor, src>>

TheSongArrives ==
  \E r \in inflight :
    /\ inflight' = inflight \ {r}
    /\ IF r[3] = latest THEN Show(r[1], r[2]) ELSE UNCHANGED <<shown, shownVer, ps, playerSong>>
    /\ UNCHANGED <<selected, latest, ver, checkFor, src>>

YouStartACheck ==
  /\ shown /= None /\ checkFor = None
  /\ checkFor' = shown
  /\ UNCHANGED <<selected, latest, inflight, shown, shownVer, ver, ps, src, playerSong>>

TheCheckFinishes ==
  /\ checkFor /= None /\ ver[checkFor] < 2
  /\ ver' = [ver EXCEPT ![checkFor] = @ + 1]
  /\ checkFor' = None
  /\ IF checkFor = selected
       THEN Show(checkFor, ver[checkFor] + 1) /\ latest' = latest + 1
       ELSE UNCHANGED <<shown, shownVer, ps, playerSong, latest>>
  /\ UNCHANGED <<selected, inflight, src>>

YouPressPlay ==
  /\ playerSong /= None /\ ps = "paused" /\ ps' = "starting"
  /\ UNCHANGED <<selected, latest, inflight, shown, shownVer, ver, checkFor, src, playerSong>>

PlaybackStarts ==
  /\ ps = "starting" /\ ps' = "playing"
  /\ UNCHANGED <<selected, latest, inflight, shown, shownVer, ver, checkFor, src, playerSong>>

YouPressPause ==
  /\ ps /= "paused" /\ ps' = "paused"
  /\ UNCHANGED <<selected, latest, inflight, shown, shownVer, ver, checkFor, src, playerSong>>

YouSwitchSource ==
  /\ playerSong /= None
  /\ \E n \in {"original", "yours"} : n /= src /\ src' = n
  /\ ps' = IF ps = "paused" THEN "paused" ELSE "starting"
  /\ UNCHANGED <<selected, latest, inflight, shown, shownVer, ver, checkFor, playerSong>>

Next == YouPickASong \/ TheSongArrives \/ YouStartACheck \/ TheCheckFinishes
     \/ YouPressPlay \/ PlaybackStarts \/ YouPressPause \/ YouSwitchSource

ShownIsSelected == shown \in {None, selected}
PlayerMatchesScreen == ps /= "paused" => playerSong = shown
SwitchKeepsPlaying == [][YouSwitchSource => (ps /= "paused" => ps' /= "paused")]_vars
NeverOlderData == [][(selected' = selected /\ shown /= None /\ shown' /= None) => shownVer' >= shownVer]_vars
CheckResultReachesYou == [][(TheCheckFinishes /\ checkFor = selected) => shownVer' = ver'[selected]]_vars

Small == latest <= 5

Spec == Init /\ [][Next]_vars
====
