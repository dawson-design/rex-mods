class RexBots < Formula
  desc "Bots that give Claude a prompt on a schedule in Rex"
  homepage "https://github.com/dawson-design/rex-mods"
  version "@VERSION@"
  license "MIT"

  depends_on :macos

  on_macos do
    on_arm do
      url "https://github.com/dawson-design/rex-mods/releases/download/rex-bots-v@VERSION@/rex-bots-@VERSION@-arm64.tar.gz"
      sha256 "@SHA_ARM64@"
    end
    on_intel do
      url "https://github.com/dawson-design/rex-mods/releases/download/rex-bots-v@VERSION@/rex-bots-@VERSION@-x86_64.tar.gz"
      sha256 "@SHA_X86_64@"
    end
  end

  def install
    bin.install "rex-bots"
  end

  test do
    assert_equal "rex-bots #{version}\n", shell_output("#{bin}/rex-bots --version")
    ENV.delete "REX_BLOCK"
    assert_match "only works in a Rex terminal", shell_output("#{bin}/rex-bots 2>&1", 1)
  end
end
