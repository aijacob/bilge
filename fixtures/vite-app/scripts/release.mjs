// semver is not in package.json (planted missing dependency).
import semver from 'semver';
import pkg from '../package.json' with { type: 'json' };

console.log('next version', semver.inc(pkg.version, 'patch'));
