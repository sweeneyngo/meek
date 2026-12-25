#!/bin/bash
cd @HERE@
./row.sh now 375x812 'screen=phone&place=songs' 'screen=phone&place=readings' 'screen=phone&place=block&type=comp%20threshold%20-14.0db' 'screen=phone&place=vocal&vocal=none' 'screen=phone&place=chain&open=1'
./row.sh low 320x568 'screen=phone&place=songs' 'screen=phone&place=readings' 'screen=phone&place=readings&pair=cockpit' 'screen=phone&place=readings&pair=terminal' 'screen=phone&place=block&type=comp%20threshold%20-14.0db'
node touch.mjs
