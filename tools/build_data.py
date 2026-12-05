#!/usr/bin/env python3
"""Builds the compact data files the game ships with.

Usage:
  python3 tools/build_data.py <airline_routes.json> <marnet_densified.json>

Inputs
  airline_routes.json   https://github.com/Jonty/airline-route-data (weekly-updated
                        real airline routes: carriers, flight minutes, distances)
  marnet_densified.json https://github.com/johnx25bd/searoute (MIT) - the global
                        shipping-lane network (derived from Eurostat's SeaRoute)

Outputs (app/src/main/assets/web/data/)
  airports.json  {"carriers":[[iata,name]...],
                  "airports":[[iata,name,city,country_code,country,lat,lon,tz]...],
                  "routes":[[[destIndex,minutes,km,[carrierIndex...]]...] per airport]}
  sea.json       {"nodes":[lon,lat,lon,lat,...], "lines":[[nodeIndex,...]...],
                  "ports":[[name,country_code,lat,lon,nodeIndex,snapKm]...]}
"""
import json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'app', 'src', 'main', 'assets', 'web', 'data')

# Major passenger / cruise / freighter-travel ports (name, country code, lat, lon)
PORTS = [
    ("Rotterdam", "NL", 51.95, 4.05), ("Hamburg", "DE", 53.54, 9.97), ("Antwerp", "BE", 51.27, 4.33),
    ("Southampton", "GB", 50.89, -1.40), ("Le Havre", "FR", 49.48, 0.11), ("Bilbao", "ES", 43.35, -3.04),
    ("Lisbon", "PT", 38.70, -9.15), ("Barcelona", "ES", 41.35, 2.17), ("Marseille", "FR", 43.33, 5.34),
    ("Genoa", "IT", 44.40, 8.92), ("Civitavecchia (Rome)", "IT", 42.09, 11.79), ("Naples", "IT", 40.84, 14.26),
    ("Venice", "IT", 45.43, 12.33), ("Piraeus (Athens)", "GR", 37.94, 23.63), ("Istanbul", "TR", 41.01, 28.98),
    ("Valletta", "MT", 35.89, 14.51), ("Tangier", "MA", 35.79, -5.81), ("Port Said", "EG", 31.26, 32.31),
    ("Alexandria", "EG", 31.19, 29.87), ("Haifa", "IL", 32.82, 35.00), ("Jeddah", "SA", 21.48, 39.17),
    ("Dubai (Jebel Ali)", "AE", 25.01, 55.06), ("Muscat", "OM", 23.63, 58.57), ("Mumbai", "IN", 18.95, 72.84),
    ("Kochi", "IN", 9.96, 76.26), ("Colombo", "LK", 6.95, 79.84), ("Chennai", "IN", 13.10, 80.30),
    ("Chittagong", "BD", 22.31, 91.80), ("Yangon", "MM", 16.77, 96.17), ("Singapore", "SG", 1.26, 103.84),
    ("Port Klang", "MY", 3.00, 101.39), ("Bangkok (Laem Chabang)", "TH", 13.08, 100.88),
    ("Ho Chi Minh City", "VN", 10.77, 106.71), ("Jakarta", "ID", -6.10, 106.88), ("Manila", "PH", 14.59, 120.96),
    ("Hong Kong", "HK", 22.29, 114.16), ("Kaohsiung", "TW", 22.61, 120.28), ("Shanghai", "CN", 31.23, 121.49),
    ("Qingdao", "CN", 36.07, 120.32), ("Tianjin", "CN", 38.98, 117.79), ("Busan", "KR", 35.10, 129.04),
    ("Yokohama", "JP", 35.45, 139.65), ("Kobe", "JP", 34.68, 135.20), ("Vladivostok", "RU", 43.11, 131.88),
    ("Sydney", "AU", -33.86, 151.21), ("Melbourne", "AU", -37.84, 144.93), ("Brisbane", "AU", -27.38, 153.17),
    ("Perth (Fremantle)", "AU", -32.05, 115.74), ("Darwin", "AU", -12.47, 130.85), ("Auckland", "NZ", -36.84, 174.77),
    ("Papeete", "PF", -17.54, -149.57), ("Suva", "FJ", -18.13, 178.42), ("Honolulu", "US", 21.31, -157.87),
    ("Los Angeles", "US", 33.74, -118.27), ("San Francisco", "US", 37.80, -122.40), ("Seattle", "US", 47.60, -122.34),
    ("Vancouver", "CA", 49.29, -123.11), ("Anchorage", "US", 61.22, -149.89), ("San Diego", "US", 32.71, -117.17),
    ("Ensenada", "MX", 31.85, -116.62), ("Puerto Vallarta", "MX", 20.65, -105.24), ("Balboa (Panama City)", "PA", 8.95, -79.57),
    ("Colón", "PA", 9.36, -79.90), ("Callao (Lima)", "PE", -12.05, -77.15), ("Guayaquil", "EC", -2.27, -79.91),
    ("Valparaíso", "CL", -33.03, -71.62), ("Punta Arenas", "CL", -53.16, -70.90), ("Ushuaia", "AR", -54.81, -68.30),
    ("Buenos Aires", "AR", -34.60, -58.37), ("Montevideo", "UY", -34.90, -56.21), ("Santos (São Paulo)", "BR", -23.96, -46.30),
    ("Rio de Janeiro", "BR", -22.89, -43.18), ("Salvador", "BR", -12.97, -38.51), ("Recife", "BR", -8.06, -34.87),
    ("Cartagena", "CO", 10.40, -75.53), ("Kingston", "JM", 17.97, -76.79), ("San Juan", "PR", 18.46, -66.10),
    ("Bridgetown", "BB", 13.10, -59.63), ("Havana", "CU", 23.14, -82.35), ("Nassau", "BS", 25.08, -77.35),
    ("Miami", "US", 25.77, -80.17), ("New Orleans", "US", 29.94, -90.06), ("Houston (Galveston)", "US", 29.31, -94.79),
    ("Savannah", "US", 32.08, -81.09), ("New York", "US", 40.69, -74.04), ("Boston", "US", 42.35, -71.04),
    ("Halifax", "CA", 44.64, -63.57), ("Montreal", "CA", 45.50, -73.55), ("St. John's", "CA", 47.56, -52.71),
    ("Reykjavík", "IS", 64.15, -21.94), ("Tórshavn", "FO", 62.01, -6.77), ("Bergen", "NO", 60.40, 5.32),
    ("Oslo", "NO", 59.90, 10.73), ("Copenhagen", "DK", 55.69, 12.60), ("Gothenburg", "SE", 57.70, 11.95),
    ("Stockholm", "SE", 59.32, 18.08), ("Helsinki", "FI", 60.16, 24.95), ("Tallinn", "EE", 59.45, 24.77),
    ("Saint Petersburg", "RU", 59.93, 30.21), ("Gdańsk", "PL", 54.40, 18.67), ("Dublin", "IE", 53.35, -6.21),
    ("Liverpool", "GB", 53.40, -3.00), ("Dover", "GB", 51.12, 1.33), ("Calais", "FR", 50.97, 1.86),
    ("Las Palmas (Canary Is.)", "ES", 28.14, -15.42), ("Funchal (Madeira)", "PT", 32.64, -16.91),
    ("Ponta Delgada (Azores)", "PT", 37.74, -25.67), ("Dakar", "SN", 14.68, -17.43), ("Abidjan", "CI", 5.29, -4.01),
    ("Lagos", "NG", 6.44, 3.39), ("Luanda", "AO", -8.80, 13.24), ("Walvis Bay", "NA", -22.95, 14.50),
    ("Cape Town", "ZA", -33.91, 18.43), ("Durban", "ZA", -29.87, 31.03), ("Maputo", "MZ", -25.97, 32.56),
    ("Port Louis", "MU", -20.16, 57.50), ("Toamasina", "MG", -18.15, 49.41), ("Dar es Salaam", "TZ", -6.82, 39.29),
    ("Zanzibar", "TZ", -6.16, 39.19), ("Mombasa", "KE", -4.06, 39.67), ("Djibouti", "DJ", 11.60, 43.13),
    ("Victoria (Seychelles)", "SC", -4.62, 55.45), ("Malé", "MV", 4.18, 73.51), ("Nouméa", "NC", -22.27, 166.44),
    ("Port Moresby", "PG", -9.47, 147.15), ("Nuuk", "GL", 64.17, -51.74), 
    ("Tromsø", "NO", 69.65, 18.96), ("Murmansk", "RU", 68.97, 33.05),
]


def hav(lat1, lon1, lat2, lon2):
    r = math.pi / 180
    a = math.sin((lat2 - lat1) * r / 2) ** 2 + math.cos(lat1 * r) * math.cos(lat2 * r) * math.sin((lon2 - lon1) * r / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(a)))


def build_air(path):
    d = json.load(open(path, encoding='utf-8'))
    codes = sorted(k for k, v in d.items() if v.get('routes'))
    idx = {c: i for i, c in enumerate(codes)}
    carriers, cidx = [], {}
    airports, routes = [], []
    for c in codes:
        a = d[c]
        airports.append([c, a.get('name') or c, a.get('city_name') or '', a.get('country_code') or '',
                         a.get('country') or '', round(float(a['latitude']), 4), round(float(a['longitude']), 4),
                         a.get('timezone') or 'UTC'])
        rs = []
        for r in a['routes']:
            if r['iata'] not in idx or not r.get('min'):
                continue
            cs = []
            for car in r.get('carriers') or []:
                key = car.get('iata') or car.get('name')
                if not key:
                    continue
                if key not in cidx:
                    cidx[key] = len(carriers)
                    carriers.append([car.get('iata') or '', car.get('name') or key])
                cs.append(cidx[key])
            if not cs:
                continue
            rs.append([idx[r['iata']], int(r['min']), int(r.get('km') or 0), cs])
        routes.append(rs)
    out = {"carriers": carriers, "airports": airports, "routes": routes}
    with open(os.path.join(OUT, 'airports.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print('airports', len(airports), 'routes', sum(len(r) for r in routes), 'carriers', len(carriers))


def build_sea(path):
    d = json.load(open(path))
    nodes, nidx, lines = [], {}, []
    for f in d['features']:
        line = []
        for lon, lat in f['geometry']['coordinates']:
            k = (round(lon, 4), round(lat, 4))
            if k not in nidx:
                nidx[k] = len(nodes) // 2
                nodes += [k[0], k[1]]
            line.append(nidx[k])
        lines.append(line)
    # Only snap ports to nodes in the largest connected component
    adj = {}
    for ln in lines:
        for a, b in zip(ln, ln[1:]):
            adj.setdefault(a, set()).add(b)
            adj.setdefault(b, set()).add(a)
    seen, best = set(), set()
    for s in adj:
        if s in seen:
            continue
        comp, stack = set([s]), [s]
        while stack:
            x = stack.pop()
            for y in adj[x]:
                if y not in comp:
                    comp.add(y)
                    stack.append(y)
        seen |= comp
        if len(comp) > len(best):
            best = comp
    ports = []
    for name, cc, lat, lon in PORTS:
        bi, bd = None, 1e9
        for i in best:
            dd = hav(lat, lon, nodes[2 * i + 1], nodes[2 * i])
            if dd < bd:
                bi, bd = i, dd
        ports.append([name, cc, lat, lon, bi, round(bd)])
        if bd > 250:
            print('WARN far port', name, round(bd))
    with open(os.path.join(OUT, 'sea.json'), 'w') as f:
        json.dump({"nodes": nodes, "lines": lines, "ports": ports}, f, ensure_ascii=False, separators=(',', ':'))
    print('sea nodes', len(nodes) // 2, 'lines', len(lines), 'component', len(best), 'ports', len(ports))


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    build_air(sys.argv[1])
    build_sea(sys.argv[2])
