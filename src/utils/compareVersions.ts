const versionPattern =
  /^v?(\d+(?:\.\d+)*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;
const gitDescribePattern = /^(?:(.+)-)?(\d+)-g[0-9a-f]{4,}(?:-dirty)?$/i;

const parseVersion = (version?: string | null) => {
  const match = version?.trim().match(versionPattern);
  if (!match) return null;

  let suffix = match[2];
  let postCommits = 0n;
  if (suffix) {
    const describeMatch = suffix.match(gitDescribePattern);
    if (describeMatch) {
      postCommits = BigInt(describeMatch[2]);
      suffix = describeMatch[1];
    }
  }

  return {
    core: match[1].split('.').map(BigInt),
    // Accept compact release candidates (rc10) as well as dotted ones (rc.10).
    prerelease: suffix?.replace(/^rc(\d+)(?=\.|$)/, 'rc.$1').split('.'),
    postCommits,
  };
};

export const compareVersions = (latest?: string | null, current?: string | null) => {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return null;
  for (let i = 0; i < Math.max(a.core.length, b.core.length); i++) {
    const left = a.core[i] ?? 0n;
    const right = b.core[i] ?? 0n;
    if (left !== right) return left > right ? 1 : -1;
  }

  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  if (a.prerelease && b.prerelease) {
    for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
      const left = a.prerelease[i];
      const right = b.prerelease[i];
      if (left === undefined) return -1;
      if (right === undefined) return 1;
      if (left === right) continue;
      const leftNumeric = /^\d+$/.test(left);
      const rightNumeric = /^\d+$/.test(right);
      if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
      if (!leftNumeric) return left > right ? 1 : -1;
      const diff = BigInt(left) - BigInt(right);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
    }
  }

  if (a.postCommits !== b.postCommits) {
    return a.postCommits > b.postCommits ? 1 : -1;
  }
  return 0;
};
