{ pkgs }:
pkgs.writeShellApplication {
  name = "orpheus-artwork";
  runtimeInputs = with pkgs; [ python3 curl ffmpeg ];
  text = ''
    exec python3 ${./orpheus-artwork.py} "$@"
  '';
}
