; Extra Start menu shortcuts for trying Adaptable on one computer before going online.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\Adaptable Cloud (test).lnk" "$INSTDIR\Adaptable.exe" "--cloud" "$INSTDIR\Adaptable.exe" 0
  CreateShortCut "$SMPROGRAMS\Adaptable - second branch (test).lnk" "$INSTDIR\Adaptable.exe" "--profile=Branch2" "$INSTDIR\Adaptable.exe" 0
!macroend
!macro customUnInstall
  Delete "$SMPROGRAMS\Adaptable Cloud (test).lnk"
  Delete "$SMPROGRAMS\Adaptable - second branch (test).lnk"
!macroend
