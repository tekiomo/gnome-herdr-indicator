UUID := herdr-indicator@tekiomo.github.io
ZIP := $(UUID).shell-extension.zip
EXT_DIR := $(HOME)/.local/share/gnome-shell/extensions

.PHONY: test zip install link uninstall clean

test:
	gjs -m tests/model.test.js

$(ZIP): $(wildcard $(UUID)/*) $(wildcard $(UUID)/lib/*) $(wildcard $(UUID)/icons/*)
	gnome-extensions pack --force --extra-source=lib --extra-source=icons $(UUID)

zip: $(ZIP)

# Copies the packed extension. Log out and back in on Wayland to load it.
# A link from `make link` is removed first so the copy lands in its place.
install: $(ZIP)
	if [ -L $(EXT_DIR)/$(UUID) ]; then rm $(EXT_DIR)/$(UUID); fi
	gnome-extensions install --force $(ZIP)

# For development: link the source folder so edits apply on the next login.
link:
	@if [ -d $(EXT_DIR)/$(UUID) ] && [ ! -L $(EXT_DIR)/$(UUID) ]; then \
		echo "$(EXT_DIR)/$(UUID) is an installed copy; run make uninstall first" >&2; \
		exit 1; \
	fi
	mkdir -p $(EXT_DIR)
	ln -sfn $(CURDIR)/$(UUID) $(EXT_DIR)/$(UUID)

# `gnome-extensions uninstall` deletes the folder's contents, which through a
# link are the files in this repository, so a link is only unlinked.
uninstall:
	if [ -L $(EXT_DIR)/$(UUID) ]; then \
		gnome-extensions disable $(UUID) || true; \
		rm $(EXT_DIR)/$(UUID); \
	else \
		gnome-extensions uninstall $(UUID); \
	fi

clean:
	rm -f $(ZIP)
