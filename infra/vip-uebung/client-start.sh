#!/bin/sh
# PROSIT -- Start des Übungs-Geräts (infra/vip-drill.sh).
#
# APF=1 ahmt den Paketfilter von Android nach (Android Packet Filter im
# WLAN-Treiber): ARP-Pakete, die nicht an die eigene Adresse gerichtet sind,
# kommen nicht an. Damit verpufft die unaufgeforderte Anmeldung (arping) des
# neuen Leaders wie beim Galaxy A5 am 2026-12-11.
set -eu
if [ "${APF:-1}" = 1 ]; then
	ICH="$(ip -o -4 address show dev eth0 | awk '{print $4}' | cut -d/ -f1)"
	nft add table arp apf
	nft add chain arp apf ein '{ type filter hook input priority 0; policy accept; }'
	nft add rule arp apf ein arp daddr ip != "$ICH" counter drop
	echo "$(date +%s)000 start apf an ($ICH)"
else
	echo "$(date +%s)000 start apf aus"
fi
# Alle ARP-Pakete, die an der Schnittstelle ankommen (vor dem Filter), für
# das Protokoll des Drills.
tcpdump -l -n -e -tt -i eth0 arp >/arp.log 2>/dev/null &
exec python3 -u /client.py
