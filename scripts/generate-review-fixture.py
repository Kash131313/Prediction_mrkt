"""Build a fictional PM5 account offline from ABI defaults and explicit examples.

No network access, private files, signing keys, or historical snapshots are used.
The existing pm5_snapshot helper serializes values and checked-in contract code.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ABI = ROOT / 'contracts/PredictionMarketV5.abi.json'
TVC = ROOT / 'contracts/PredictionMarketV5.tvc'
MARKET = '0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8'
ZERO = '0:' + '0' * 64
WALLETS = ['0:' + char * 64 for char in '123456789abcdef']


def default(param):
    kind = param['type']
    if kind.startswith('map('):
        return {}
    if kind.endswith('[]'):
        return []
    if kind == 'tuple':
        return {part['name']: default(part) for part in param['components']}
    if kind == 'address':
        return ZERO
    if kind == 'bool':
        return False
    if kind in ['string', 'bytes']:
        return ''
    if kind == 'cell':
        return 'te6ccgEBAQEAAgAAAA=='
    if kind.startswith(('uint', 'int')):
        return '0'
    raise ValueError('Unsupported fixture ABI type: ' + kind)


def build_values():
    abi = json.loads(ABI.read_text())
    fields = {field['name']: field for field in abi['fields']}
    values = {name: default(field) for name, field in fields.items()}
    values.update(_pubkey='0x' + '22' * 32, _constructorFlag=True,
                  revenueAddress=WALLETS[-1], nextEventId='32', nextBetId='7',
                  configVersion='1', codeVersion='13')
    source = (ROOT / 'contracts/PredictionMarketV5.sol').read_text()
    keys = {name: int(key) for name, key in re.findall(r'uint32 constant (CFG_\w+) = (\d+);', source)}
    defaults = source.split('function _initDefaults()', 1)[1].split('function prefundNote', 1)[0]
    money = {'CFG_DEPOSIT_LOW', 'CFG_DEPOSIT_MID', 'CFG_DEPOSIT_HIGH',
             'CFG_EVENT_CREATION_FEE', 'CFG_PRIVATE_BET_CREATION_FEE',
             'CFG_MIN_BET', 'CFG_MAX_BET', 'CFG_SECONDARY_LISTING_FEE'}
    for name, number, unit in re.findall(r'config\[(CFG_\w+)\] = ([\d_]+)(?: (days|hours|minutes))?;', defaults):
        amount = int(number.replace('_', '')) * {'': 1, 'days': 86400, 'hours': 3600, 'minutes': 60}[unit]
        key = keys[name]
        values['config'][str(key)] = str(amount)
        if name in money:
            values['config'][str(key + 1000)] = str(amount)
            values['config'][str(key + 2000)] = str(amount // 1000)
    values['walletNamesByAddress'] = {wallet: 'ExampleWallet' + str(i + 1) for i, wallet in enumerate(WALLETS)}
    values['walletNamesByAddress'][WALLETS[0]] = 'ExampleCreator'
    for i, wallet in enumerate(WALLETS[:8]):
        stats = default(fields['creatorStats'] | {'type': 'tuple'})
        stats.update(reputation='500', eventsTotal='4')
        values['creatorStats'][wallet] = stats
    for event_id in range(1, 32):
        event = default(fields['events'] | {'type': 'tuple'})
        creator = WALLETS[(event_id - 1) % 8]
        if event_id == 13:
            creator = WALLETS[0]
        event.update(id=str(event_id), creator=creator, opponent=WALLETS[8] if event_id == 1 else ZERO,
                     createdAt='1700000000', deadline='1700100000', resolveBy='1700200000',
                     coolingEnd='1700300000', status='5', outcomeCount='2', winner='1',
                     creatorOutcome='1', opponentOutcome='2', isPrivate=event_id == 1,
                     inviteAccepted=event_id == 1, payWinnersEnabled=True,
                     title='Fictional review event ' + str(event_id), category='Example',
                     sources='https://example.invalid/reference',
                     conditions='Synthetic input for offline source review only.', createdConfigVersion='1')
        if event_id == 13:
            event.update(totalPool='2080000', publicPool='2080000', firstBetId='1', lastBetId='6', participantCount='6', betCount='6')
        eid = str(event_id)
        values['events'][eid] = event
        values['eventToken'][eid] = '3' if event_id == 13 else '1'
        values['outcomeNames'][eid] = {'1': 'Yes', '2': 'No'}
        values['createdEventIds'].setdefault(creator, []).append(eid)
        frozen = default(fields['eventConfigs'] | {'type': 'tuple'})
        frozen.update(eventCreationFee='100000', privateBetCreationFee='100000', minBet='1',
                      depositLow='300000', depositMid='200000', depositHigh='100000',
                      platformPercent='2', maxCreatorPercent='3', timeoutPeriod='172800',
                      coolingPeriod='300', disputeWindow='86400', ratingMinCreate='100',
                      maxActiveEvents='10', secondaryListingFee='100000', secondarySalePercent='2')
        values['eventConfigs'][eid] = frozen
    values['invitationIds'][WALLETS[8]] = ['1']
    for i, amount in enumerate([400000, 400000, 320000, 320000, 320000, 320000], 1):
        wallet = WALLETS[i]
        position = default(fields['betPositions'] | {'type': 'tuple'})
        position.update(betId=str(i), eventId='13', owner=wallet, outcome='1' if i <= 2 else '2',
                        poolKind='2', amount=str(amount), createdAt='1700000100')
        values['betPositions'][str(i)] = position
        values['userBetIds'][wallet] = [str(i)]
        values['eventUserBetIds'].setdefault('13', {})[wallet] = [str(i)]
        values['ownedPositionCount'].setdefault('13', {})[wallet] = '1'
    values['eventBetIds']['13'] = [str(i) for i in range(1, 7)]
    values['publicOutcomePools']['13'] = {'1': '800000', '2': '1280000'}
    values['publicOutcomeBetCount']['13'] = {'1': '2', '2': '4'}
    return values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--helper', type=Path, default=ROOT / 'media-server/chain-push-watcher/target/debug/pm5_snapshot')
    parser.add_argument('--check', action='store_true', help='Compare regenerated bytes without changing the checked-in fixture')
    args = parser.parse_args()
    values = build_values()
    target = ROOT / 'web/tests/fixtures/synthetic-market.json'
    with tempfile.TemporaryDirectory(prefix='4all-fictional-market-') as temp:
        state = Path(temp) / 'state.json'
        account = Path(temp) / 'account.boc'
        state.write_text(json.dumps(values))
        subprocess.run([str(args.helper.resolve()), 'new-fixture', str(TVC), str(ABI), str(state), MARKET, str(account)], check=True)
        import base64
        result = {'kind': 'synthetic-offline-pm5-account', 'address': MARKET,
                  'source': 'scripts/generate-review-fixture.py',
                  'note': 'Fictional state at the address expected by offline readers; never a chain snapshot.',
                  'account': base64.b64encode(account.read_bytes()).decode(),
                  'storage': values,
                  'artifactSha256': hashlib.sha256(TVC.read_bytes()).hexdigest()}
        serialized = json.dumps(result, indent=2) + '\n'
        if args.check:
            if not target.exists() or target.read_text() != serialized:
                raise SystemExit('Synthetic fixture differs: regenerate and review the change.')
        else:
            target.write_text(serialized)
    print(('Verified' if args.check else 'Wrote') + ' fictional fixture:', target.relative_to(ROOT))


if __name__ == '__main__':
    main()
