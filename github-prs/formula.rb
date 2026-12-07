class GithubPrs < Formula
  desc "List of your GitHub PRs for a Rex tab"
  homepage "https://github.com/dawson-design/rex-mods"
  version "@VERSION@"
  license "MIT"

  depends_on "gh"
  depends_on :macos

  on_macos do
    on_arm do
      url "https://github.com/dawson-design/rex-mods/releases/download/github-prs-v@VERSION@/github-prs-@VERSION@-arm64.tar.gz"
      sha256 "@SHA_ARM64@"
    end
    on_intel do
      url "https://github.com/dawson-design/rex-mods/releases/download/github-prs-v@VERSION@/github-prs-@VERSION@-x86_64.tar.gz"
      sha256 "@SHA_X86_64@"
    end
  end

  def install
    bin.install "github-prs"
  end

  test do
    assert_equal "github-prs #{version}\n", shell_output("#{bin}/github-prs --version")
    (testpath/".config/github-prs/settings.json").write '{ "host": "not a host" }'
    assert_match "must be a host name", shell_output("#{bin}/github-prs 2>&1", 1)
  end
end
